// plex.tv sign-in (PIN / plex.tv/link) and server discovery.
import { request, clientId, PRODUCT, query } from './client.js';
import { log, warn } from '../util/log.js';
import * as store from '../util/store.js';

const TV = 'https://plex.tv/api/v2';

export async function createPin() {
  // Non-strong PINs are the 4-character codes plex.tv/link accepts.
  return request(TV + '/pins', { method: 'POST', params: { strong: 'false' } });
}

export async function checkPin(id) {
  const pin = await request(TV + '/pins/' + id);
  return pin.authToken || null;
}

// Link that signs this device in from a phone, encoded in the login QR code.
export function authAppUrl(code) {
  return 'https://app.plex.tv/auth#?' + query({
    clientID: clientId,
    code,
    'context[device][product]': PRODUCT,
  });
}

export async function getUser(token) {
  return request(TV + '/user', { token });
}

// Plex Home: the account's users, and switching to one (its PIN when it has
// one). The switch answers with that user, including its own authToken.
export async function homeUsers(token) {
  const json = await request(TV + '/home/users', { token });
  return json.users || [];
}

export async function friends(token) {
  const json = await request(TV + '/friends', { token });
  return Array.isArray(json) ? json : [];
}

// Cached friend/shared-user list so avatars appear immediately without waiting
// on plex.tv; refreshed in the background and only saved when it changes.
export function cachedKnownUsers() {
  return store.get('knownUsers') || [];
}

// Persisted avatar data URLs (96x96 JPEG, ~3 KB each) keyed by original URL so
// profile pictures survive app restarts without re-downloading.
export function cachedAvatar(url) {
  if (!url) return '';
  const map = store.get('avatars') || {};
  return map[url] || url;
}

const cachingAvatars = new Set();
export function cacheAvatar(url) {
  if (!url || cachingAvatars.has(url)) return;
  const map = store.get('avatars') || {};
  if (map[url]) return;
  cachingAvatars.add(url);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    cachingAvatars.delete(url);
    try {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 96;
      c.getContext('2d').drawImage(img, 0, 0, 96, 96);
      const data = c.toDataURL('image/jpeg', 0.82);
      const cur = Object.assign({}, store.get('avatars') || {});
      cur[url] = data;
      store.set('avatars', cur);
    } catch (e) { /* tainted canvas (no CORS): keep using the URL */ }
  };
  img.onerror = () => cachingAvatars.delete(url);
  img.src = url;
}

function pruneAvatars(keepUrls) {
  const map = store.get('avatars');
  if (!map) return;
  const keep = new Set(keepUrls.filter(Boolean));
  let changed = false;
  const next = {};
  for (const k in map) {
    if (keep.has(k)) next[k] = map[k];
    else changed = true;
  }
  if (changed) store.set('avatars', Object.keys(next).length ? next : undefined);
}

// Everyone who shares a server with this account (v1 /api/users XML), plus
// Plex Friends and Home users, so shared-server owners and leaderboard users
// always have an avatar.
export async function knownUsers(token) {
  const xmlUsers = request('https://plex.tv/api/users', { token, raw: true, headers: { Accept: 'application/xml' } })
    .then(r => r.text())
    .then(text => {
      const doc = new DOMParser().parseFromString(text, 'application/xml');
      return Array.from(doc.getElementsByTagName('User')).map(u => ({
        id: u.getAttribute('id') || '',
        username: u.getAttribute('username') || '',
        title: u.getAttribute('title') || '',
        friendlyName: '',
        email: u.getAttribute('email') || '',
        thumb: u.getAttribute('thumb') || '',
        servers: Array.from(u.getElementsByTagName('Server')).map(s => s.getAttribute('machineIdentifier')).filter(Boolean),
      }));
    }).catch(() => []);
  const norm = u => ({
    id: u.id != null ? String(u.id) : '',
    username: u.username || '',
    title: u.title || '',
    friendlyName: u.friendlyName || '',
    email: u.email || '',
    thumb: u.thumb || '',
    servers: u.servers || [],
  });
  const [shared, fr, home] = await Promise.all([
    xmlUsers,
    friends(token).catch(() => []),
    homeUsers(token).catch(() => []),
  ]);
  const merged = shared.concat(fr.map(norm), home.map(norm));
  if (merged.length) {
    const prev = store.get('knownUsers');
    if (JSON.stringify(prev) !== JSON.stringify(merged)) store.set('knownUsers', merged);
    const urls = merged.map(u => u.thumb).filter(Boolean);
    pruneAvatars(urls);
    urls.forEach(cacheAvatar);
    return merged;
  }
  return cachedKnownUsers();
}

export function switchHomeUser(token, uuid, pin) {
  return request(TV + '/home/users/' + uuid + '/switch', { method: 'POST', token, params: pin ? { pin } : undefined });
}

export async function getServers(token) {
  const resources = await request(TV + '/resources', {
    token, params: { includeHttps: 1, includeRelay: 1, includeIPv6: 0 },
  });
  return resources.filter(r => (r.provides || '').indexOf('server') !== -1);
}

function probe(uri, token, timeout) {
  const started = Date.now();
  return request(uri + '/identity', { token, timeout }).then(() => ({ uri, ms: Date.now() - started }));
}

// Plain HTTP on the LAN is the fastest path on a TV CPU (no TLS), so try that
// first, then the plex.direct HTTPS URLs, then remote, then relay.
export function candidateUris(resource) {
  const conns = resource.connections || [];
  const local = conns.filter(c => c.local && !c.relay);
  const remote = conns.filter(c => !c.local && !c.relay);
  const relay = conns.filter(c => c.relay);
  const tiers = [];
  if (resource.httpsRequired !== true) {
    tiers.push(local.map(c => 'http://' + c.address + ':' + c.port));
  }
  tiers.push(local.map(c => c.uri));
  tiers.push(remote.map(c => c.uri));
  tiers.push(relay.map(c => c.uri));
  return tiers.filter(t => t.length);
}

function firstSuccess(promises) {
  return new Promise((resolve, reject) => {
    let pending = promises.length;
    if (!pending) reject(new Error('no candidates'));
    promises.forEach(p => p.then(resolve, () => { if (--pending === 0) reject(new Error('all failed')); }));
  });
}

// Try direct tiers (local HTTP, local HTTPS, remote) before Plex Relay so we
// know whether a server is directly reachable, relay-only, or offline.
export async function probeServer(resource) {
  const token = resource.accessToken;
  const conns = resource.connections || [];
  const local = conns.filter(c => c.local && !c.relay);
  const remote = conns.filter(c => !c.local && !c.relay);
  const relay = conns.filter(c => c.relay);
  const directTiers = [];
  if (resource.httpsRequired !== true && local.length) {
    directTiers.push(local.map(c => 'http://' + c.address + ':' + c.port));
  }
  if (local.length) directTiers.push(local.map(c => c.uri));
  if (remote.length) directTiers.push(remote.map(c => c.uri));

  for (const tier of directTiers) {
    try {
      const hit = await firstSuccess(tier.map(uri => probe(uri, token, 4000)));
      log('connected to', resource.name, 'via', hit.uri, hit.ms + 'ms');
      return { status: 'direct', uri: hit.uri, ms: hit.ms };
    } catch (e) {
      warn('connection tier failed', tier.join(', '));
    }
  }
  if (relay.length) {
    const tier = relay.map(c => c.uri);
    try {
      const hit = await firstSuccess(tier.map(uri => probe(uri, token, 4000)));
      log('connected to', resource.name, 'via relay', hit.uri, hit.ms + 'ms');
      return { status: 'relay', uri: hit.uri, ms: hit.ms };
    } catch (e) {
      warn('connection tier failed', tier.join(', '));
    }
  }
  return { status: 'offline', uri: null, ms: 0 };
}

export async function connect(resource) {
  const res = await probeServer(resource);
  if (res.uri) return res.uri;
  throw new Error('Could not reach ' + resource.name);
}
