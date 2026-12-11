// Who is signed in and which server we're talking to. Persisted so a restart
// goes straight to the home screen.
import * as store from './util/store.js';
import { Server } from './plex/server.js';
import { getServers, connect } from './plex/auth.js';
import { log } from './util/log.js';

export const session = {
  token: store.get('token'),
  user: store.get('user'),
  server: null,
};

const saved = store.get('server');
if (saved) session.server = new Server(saved);

// Servers other people share with you, browsed beside your own (plex/shared.js
// connects them). Kept so a restart shows their tiles before they're reached.
session.shared = (store.get('sharedServers') || []).map(s => new Server(s));
// Every shared server seen this run: one turned off or not reached since
// still answers for its own tiles (still on screen, or cached), so they are
// never taken for your own server's titles with the same ratingKey.
const seen = new Map(session.shared.map(s => [s.id, s]));

// The server an item (a title, a hub, a version) came from: Server.get marks
// what it returns with its id. Unmarked things are your own server's. One
// never seen gets a stand-in that reaches nothing.
export function serverOf(x) {
  const id = x && x.$srv;
  if (!id || !session.server || id === session.server.id) return session.server;
  let s = session.shared.find(s => s.id === id) || seen.get(id);
  if (!s) { s = new Server({ uri: 'http://127.0.0.1:9', token: '', name: 'Unavailable', id }); seen.set(id, s); }
  return s;
}

// Is it from a server someone shared with you (so owner-only actions are out)?
export const isShared = x => serverOf(x) !== session.server;

export function setShared(list) {
  session.shared = list;
  list.forEach(s => seen.set(s.id, s));
  store.set('sharedServers', list.length ? list.map(s => s.info()) : undefined);
}

// What one user saw mustn't show for the next (a kid's account after the
// admin's): caches kept in memory register here and are emptied on sign-in.
const forgetters = [];
export function onUserChange(fn) { forgetters.push(fn); }

export function signIn(token, user) {
  session.token = token;
  session.user = { title: user.title || user.username, username: user.username, thumb: user.thumb, uuid: user.uuid };
  store.set('token', token);
  store.set('user', session.user);
  seen.clear();
  setShared([]); // each user has their own shares
  forgetters.forEach(fn => fn());
}

export function useServer(resource, uri) {
  session.server = new Server({ uri, token: resource.accessToken, name: resource.name, id: resource.clientIdentifier });
  store.set('server', { uri, token: resource.accessToken, name: resource.name, id: resource.clientIdentifier });
}

export function signOut() {
  session.token = null;
  session.user = null;
  session.server = null;
  session.shared = [];
  seen.clear();
  store.set('sharedServers', undefined);
  store.set('token', undefined);
  store.set('user', undefined);
  store.set('server', undefined);
  forgetRows();
  store.set('homeToken', undefined);
  store.set('knownUsers', undefined);
  store.set('avatars', undefined);
}

// Rows kept to show at once (Home's and each library's): never another user's.
export function forgetRows() {
  store.set('homeCache', undefined);
  store.set('homeSharedSections', undefined);
  store.keys('libRows:').forEach(k => store.set(k, undefined));
}

// The saved URI can go stale (DHCP, remote vs. home). Re-resolve it from plex.tv.
export async function reconnect() {
  const servers = await getServers(session.token);
  const current = session.server && servers.find(s => s.clientIdentifier === session.server.id);
  const resource = current || servers[0];
  if (!resource) throw new Error('No Plex servers on this account');
  const uri = await connect(resource);
  useServer(resource, uri);
  log('reconnected', resource.name, uri);
  return session.server;
}
