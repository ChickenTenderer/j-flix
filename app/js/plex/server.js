// Plex Media Server API, scoped to the features this client uses.
import { request, withQuery, identity } from './client.js';
import { pref } from '../util/prefs.js';

const SUPPORTED_HUB_TYPES = { movie: 1, show: 1, episode: 1, season: 1, mixed: 1, clip: 1, artist: 1, album: 1, track: 1 };

function renameHub(h) {
  return h.title === 'Recently Played Music' ? Object.assign({}, h, { title: 'Recently Played Artists' }) : h;
}

// Asked from the TV with X-Plex-Platform "Samsung", Plex answers every file's
// container as "xxx" (the same request from a computer gets "mkv"), which
// ruled out direct play. Take it from the file's extension instead.
const EXT_CONTAINER = { mkv: 'mkv', mp4: 'mp4', m4v: 'mp4', mov: 'mov', webm: 'webm', avi: 'avi', ts: 'mpegts', m2ts: 'mpegts', mts: 'mpegts', wmv: 'asf', flv: 'flv', mpg: 'mpeg', mpeg: 'mpeg', mp3: 'mp3', flac: 'flac', m4a: 'mp4', aac: 'aac', ogg: 'ogg', opus: 'opus', wav: 'wav', wma: 'asf', alac: 'mp4', aiff: 'aiff' };
function fixContainers(list) {
  if (!Array.isArray(list)) return;
  list.forEach(m => (m.Media || []).forEach(media => {
    const parts = media.Part || [];
    parts.forEach(p => {
      if (p.container !== 'xxx') return;
      const ext = /\.([a-z0-9]+)$/i.exec(p.file || '');
      p.container = ext && EXT_CONTAINER[ext[1].toLowerCase()] || undefined;
    });
    if (media.container === 'xxx') media.container = parts[0] && parts[0].container || undefined;
  }));
}

// Marks titles (and their versions) with the server they came from, so the
// rest of the app asks that server about them (session.js serverOf). Kept as a
// plain field so it survives Home's cache and Object.assign copies.
function mark(list, id) {
  if (!Array.isArray(list)) return;
  list.forEach(m => {
    if (!m || typeof m !== 'object') return;
    m.$srv = id;
    (m.Media || []).forEach(media => { media.$srv = id; });
    if (m.OnDeck && m.OnDeck.Metadata) mark(m.OnDeck.Metadata, id);
    if (m.Extras && m.Extras.Metadata) mark(m.Extras.Metadata, id);
  });
}

export class Server {
  // owner: the plex.tv name of whoever shared it with you (none: it's yours).
  constructor({ uri, token, name, id, owner = '' }) {
    this.uri = uri;
    this.token = token;
    this.name = name;
    this.id = id;
    this.owner = owner;
    this.cache = new Map();
  }

  // What's saved to reach it again.
  info() {
    return { uri: this.uri, token: this.token, name: this.name, id: this.id, owner: this.owner || undefined };
  }

  mark(data) {
    if (!data) return data;
    mark(data.Metadata, this.id);
    (data.Hub || []).forEach(hb => { hb.$srv = this.id; mark(hb.Metadata, this.id); });
    if (data.OnDeck && data.OnDeck.Metadata) mark(data.OnDeck.Metadata, this.id);
    return data;
  }

  async get(path, params, { maxAge = 0 } = {}) {
    const key = withQuery(path, params);
    if (maxAge) {
      const hit = this.cache.get(key);
      if (hit && Date.now() - hit.t < maxAge) return hit.data;
    }
    const json = await request(this.uri + path, { token: this.token, params });
    const data = this.mark(json.MediaContainer || json);
    fixContainers(data.Metadata);
    if (maxAge) this.cache.set(key, { t: Date.now(), data });
    return data;
  }

  invalidate() {
    this.cache.clear();
  }

  bustArtwork(ratingKey, kind, paths) {
    if (!this._artBust) this._artBust = new Map();
    if (!this._artPaths) this._artPaths = new Map();
    if (ratingKey != null) {
      const k = String(ratingKey);
      const now = Date.now();
      this._artBust.set(k + ':' + (kind || 'thumb'), now);
      this._artBust.set(k, now);
      if (paths) this._artPaths.set(k, Object.assign(this._artPaths.get(k) || {}, paths));
    }
  }

  artworkVersion(ratingKey) {
    return this._artBust && ratingKey != null ? (this._artBust.get(String(ratingKey)) || 0) : 0;
  }

  // Posters/backdrops resized (and optionally blurred) by the server, so the TV
  // only ever downloads and decodes pixels it actually shows.
  image(path, width, height, { blur = 0, quality = 85, format = 'jpeg' } = {}) {
    if (!path) return '';
    let urlPath = path;
    let v;
    const m = this._artBust && String(path).match(/\/library\/metadata\/(\d+)\/(thumb|art|clearLogo)\b/);
    if (m) {
      v = this._artBust.get(m[1] + ':' + m[2]);
      const ov = this._artPaths && this._artPaths.get(m[1]);
      if (ov && ov[m[2]]) urlPath = ov[m[2]];
    }
    return withQuery(this.uri + '/photo/:/transcode', {
      width, height, minSize: 1, upscale: 1, blur: blur || undefined,
      quality, format, url: urlPath, _v: v || undefined, 'X-Plex-Token': this.token,
    });
  }

  url(path, params) {
    return withQuery(this.uri + path, Object.assign({ 'X-Plex-Token': this.token }, params));
  }

  async allSections() {
    const mc = await this.get('/library/sections', null, { maxAge: 300000 });
    return (mc.Directory || []).map(d => Object.assign({}, d, { $srv: this.id }));
  }

  async sections() {
    const all = await this.allSections();
    const hidden = pref('libraryHidden');
    const order = pref('libraryOrder') || [];
    const shown = hidden == null
      ? all.filter(d => d.type === 'movie' || d.type === 'show' || d.type === 'artist')
      : all.filter(d => !hidden.includes(String(d.key)));
    if (!order.length) return shown;
    const rank = k => { const i = order.indexOf(String(k)); return i < 0 ? 1e9 : i; };
    return shown.slice().sort((a, b) => rank(a.key) - rank(b.key));
  }

  async photoSections() {
    const mc = await this.get('/library/sections', null, { maxAge: 300000 });
    return (mc.Directory || []).filter(d => d.type === 'photo').map(d => Object.assign({}, d, { $srv: this.id }));
  }

  // Home's rows. Continue Watching comes from /hubs/continueWatching: started
  // and next-up episodes in one list (the official app's), which honours
  // "Remove from Continue Watching". It replaces the older Continue Watching
  // and On Deck hubs in /hubs, which don't.
  async hubs() {
    const [mc, cw] = await Promise.all([
      this.get('/hubs', { count: 24, includeExternalMedia: 0 }),
      this.get('/hubs/continueWatching', { count: 24 }).catch(() => null),
    ]);
    let hubs = (mc.Hub || []).filter(h => h.size > 0 && SUPPORTED_HUB_TYPES[h.type] && h.Metadata).map(renameHub);
    const merged = cw && (cw.Hub || [])[0];
    if (!merged) return hubs;
    const at = hubs.findIndex(h => /continue|ondeck/i.test(h.hubIdentifier));
    hubs = hubs.filter(h => !/continue|ondeck/i.test(h.hubIdentifier));
    if (merged.Metadata && merged.Metadata.length) {
      hubs.splice(at < 0 ? 0 : at, 0, Object.assign({}, merged, { hubIdentifier: 'home.continue', title: 'Continue Watching' }));
    }
    return hubs;
  }

  // The signed-in user's playlists (each Plex Home user has their own).
  async playlists(type = 'video') {
    const mc = await this.get('/playlists', { playlistType: type });
    return mc.Metadata || [];
  }

  playlistUri(ratingKey) {
    return 'server://' + this.id + '/com.plexapp.plugins.library/library/metadata/' + ratingKey;
  }

  addToPlaylist(playlistId, ratingKey) {
    return request(this.uri + '/playlists/' + playlistId + '/items', {
      method: 'PUT', token: this.token, params: { uri: this.playlistUri(ratingKey) },
    });
  }

  async createPlaylist(title, ratingKey, type = 'video') {
    const mc = await request(this.uri + '/playlists', {
      method: 'POST', token: this.token, params: { type, title, smart: 0, uri: this.playlistUri(ratingKey) },
    });
    return ((mc.MediaContainer || mc).Metadata || [])[0] || null;
  }

  // playlistItemID: the item's place in this playlist (not its ratingKey).
  removeFromPlaylist(playlistId, playlistItemID) {
    return request(this.uri + '/playlists/' + playlistId + '/items/' + playlistItemID, { method: 'DELETE', token: this.token });
  }

  async sectionHubs(sectionId) {
    const mc = await this.get('/hubs/sections/' + sectionId, { count: 24 });
    return (mc.Hub || []).filter(h => h.size > 0 && SUPPORTED_HUB_TYPES[h.type] && h.Metadata).map(renameHub);
  }

  // query: extra filters as Plex query parameters, e.g. { genre: 4, 'hdr!': 1, title: 'star' }
  // (from the section's /filters; a trailing ! negates). summary: keep summaries (list view).
  async items(sectionId, start, size, { sort = 'titleSort', type, unwatched = false, query = null, summary = false } = {}) {
    const mc = await this.get('/library/sections/' + sectionId + '/all', Object.assign({
      sort, type, unwatched: unwatched ? 1 : undefined,
      'X-Plex-Container-Start': start,
      'X-Plex-Container-Size': size,
      excludeFields: summary ? 'tagline' : 'summary,tagline',
    }, query || {}));
    return { total: mc.totalSize != null ? mc.totalSize : mc.size, items: mc.Metadata || [] };
  }

  async collections(sectionId, start, size) {
    return this.page('/library/sections/' + sectionId + '/collections', start, size);
  }

  // Collections are the library's, so these change them for every user.
  // type: 1 movies, 2 shows (the library's kind).
  async createCollection(sectionId, type, title, ratingKey) {
    const mc = await request(this.uri + '/library/collections', {
      method: 'POST', token: this.token, params: { type, title, smart: 0, sectionId, uri: this.playlistUri(ratingKey) },
    });
    return ((mc.MediaContainer || mc).Metadata || [])[0] || null;
  }

  addToCollection(id, ratingKey) {
    return request(this.uri + '/library/collections/' + id + '/items', { method: 'PUT', token: this.token, params: { uri: this.playlistUri(ratingKey) } });
  }

  removeFromCollection(id, ratingKey) {
    return request(this.uri + '/library/collections/' + id + '/items/' + ratingKey, { method: 'DELETE', token: this.token });
  }

  // Collection groups (J-FLIX's nested collections): the labels a library's
  // collections have, the collections with one, and putting one in a group
  // (its labels become just that one; null takes `old` off).
  async collectionLabels(sectionId) {
    return (await this.get('/library/sections/' + sectionId + '/label', { type: 18 })).Directory || [];
  }

  async labelledCollections(sectionId, label) {
    return (await this.get('/library/sections/' + sectionId + '/all', { type: 18, label, sort: 'titleSort' })).Metadata || [];
  }

  setCollectionGroup(sectionId, id, group, old) {
    const params = { type: 18, id, 'label.locked': 1 };
    if (group) params['label[0].tag.tag'] = group;
    else if (old.length) params['label[].tag.tag-'] = old.join(',');
    else return Promise.resolve();
    return request(this.uri + '/library/sections/' + sectionId + '/all', { method: 'PUT', token: this.token, params, raw: true });
  }

  // What Plex plays before a movie (Cinema Trailers, then the server's
  // pre-roll video): a play queue asked for `count` trailers, up to the movie.
  async prerolls(ratingKey, count) {
    const json = await request(this.uri + '/playQueues', { method: 'POST', token: this.token, params: {
      type: 'video', uri: 'server://' + this.id + '/com.plexapp.plugins.library/library/metadata/' + ratingKey,
      extrasPrefixCount: count, continuous: 0,
    } });
    const items = (json && json.MediaContainer && this.mark(json.MediaContainer).Metadata) || [];
    const at = items.findIndex(m => String(m.ratingKey) === String(ratingKey));
    return at > 0 ? items.slice(0, at) : [];
  }

  // Plex's built-in Artist Radio: ask the artist for its station key, then
  // create an audio play queue from that station (mixes in similar artists).
  async artistRadio(ratingKey, playQueueID, centerItemId) {
    if (playQueueID) {
      const params = { own: 1, window: 20 };
      if (centerItemId) params.center = centerItemId;
      const json = await request(this.uri + '/playQueues/' + playQueueID, { token: this.token, params });
      const mc = json && json.MediaContainer;
      const items = (mc && this.mark(mc).Metadata) || [];
      const tracks = items.filter(t => t.type === 'track');
      tracks.playQueueID = (mc && mc.playQueueID) || playQueueID;
      return tracks;
    }
    const mc = await this.get('/library/metadata/' + ratingKey, { includeStations: 1 });
    const artist = mc && mc.Metadata && mc.Metadata[0];
    const stations = artist && artist.Stations && artist.Stations.Metadata;
    const stationKey = (stations && stations[0] && stations[0].key)
      || ('/library/metadata/' + ratingKey + '/station/com.plexapp.plugins.library');
    const json = await request(this.uri + '/playQueues', { method: 'POST', token: this.token, params: {
      type: 'audio',
      uri: 'server://' + this.id + '/com.plexapp.plugins.library' + stationKey,
      continuous: 1,
      shuffle: 0,
      repeat: 0,
    } });
    const pq = json && json.MediaContainer;
    const items = (pq && this.mark(pq).Metadata) || [];
    const tracks = items.filter(t => t.type === 'track');
    tracks.playQueueID = pq && pq.playQueueID;
    return tracks;
  }

  renameCollection(sectionId, id, title) {
    return request(this.uri + '/library/sections/' + sectionId + '/all', {
      method: 'PUT', token: this.token, params: { type: 18, id, 'title.value': title, 'title.locked': 1 },
    });
  }

  deleteCollection(id) {
    return request(this.uri + '/library/collections/' + id, { method: 'DELETE', token: this.token });
  }

  // A collection's items in the collection's own order (the server ignores
  // sort and filters here, smart collections included).
  async collectionItems(ratingKey, start, size) {
    return this.page('/library/collections/' + ratingKey + '/children', start, size);
  }

  // full: with summaries and taglines (Home's hero shows them); grids leave them out.
  async page(path, start, size, { full = false } = {}) {
    const mc = await this.get(path, {
      'X-Plex-Container-Start': start,
      'X-Plex-Container-Size': size,
      excludeFields: full ? undefined : 'summary,tagline',
    });
    return { total: mc.totalSize != null ? mc.totalSize : mc.size, items: mc.Metadata || [] };
  }

  // What to say about a season: its own summary, or its show's when it has
  // none (Plex leaves most season summaries empty). The show's is cached.
  async seasonSummary(season) {
    if (season.summary || !season.parentRatingKey) return season.summary || '';
    try {
      const mc = await this.get('/library/metadata/' + season.parentRatingKey, { excludeElements: 'Role,Genre,Director,Writer,Country,Image' }, { maxAge: 3600000 });
      return ((mc.Metadata || [])[0] || {}).summary || '';
    } catch (e) {
      return '';
    }
  }

  // checkFiles: each Part says whether its file is still there (exists, accessible).
  async metadata(ratingKey, { markers = false, extras = false, chapters = false, checkFiles = false } = {}) {
    const mc = await this.get('/library/metadata/' + ratingKey, {
      includeOnDeck: 1, includeExtras: extras ? 1 : 0, includeMarkers: markers ? 1 : undefined,
      includeChapters: chapters ? 1 : undefined, checkFiles: checkFiles ? 1 : undefined,
    });
    const item = (mc.Metadata || [])[0];
    if (item && mc.OnDeck && mc.OnDeck.Metadata) item.onDeck = mc.OnDeck.Metadata[0];
    return item;
  }

  // Lightweight batch fetch of Rating[] and Guid[] for Home hero badges.
  async ratingsBatch(ratingKeys) {
    if (!ratingKeys.length) return [];
    const mc = await this.get('/library/metadata/' + ratingKeys.join(','), {
      excludeElements: 'Role,Genre,Director,Writer,Country,Image,Media,Chapter,Marker,Producer,Similar,UltraBlurColors,Collection,Field,Studio',
    });
    return mc.Metadata || [];
  }

  // Every episode of a show, in order.
  async allLeaves(ratingKey) {
    const mc = await this.get('/library/metadata/' + ratingKey + '/allLeaves');
    return mc.Metadata || [];
  }

  async children(ratingKey) {
    const mc = await this.get('/library/metadata/' + ratingKey + '/children', { excludeAllLeaves: 1 });
    return mc.Metadata || [];
  }

  // Titles, plus actors and directors (shown as people, opening their page).
  async search(q) {
    const mc = await this.get('/hubs/search', { query: q, limit: 30, includeCollections: 0 });
    return (mc.Hub || []).filter(h => h.size > 0 && (SUPPORTED_HUB_TYPES[h.type] || h.type === 'actor' || h.type === 'director')
      && (h.Metadata || h.Directory));
  }

  // Subtitles the server can fetch from its providers (OpenSubtitles).
  async searchSubtitles(ratingKey, language) {
    const mc = await this.get('/library/metadata/' + ratingKey + '/subtitles', { language, hearingImpaired: 0, forced: 0 });
    return mc.Stream || [];
  }

  // Downloads a search result and attaches it to the item as an external stream.
  downloadSubtitle(ratingKey, stream) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/subtitles', {
      method: 'PUT', token: this.token, timeout: 30000,
      params: {
        key: stream.key, codec: stream.codec, language: stream.languageCode,
        hearingImpaired: stream.hearingImpaired ? 1 : 0, forced: stream.forced ? 1 : 0,
        providerTitle: stream.providerTitle,
      },
    });
  }

  timeline(params) {
    return request(this.uri + '/:/timeline', { token: this.token, params, timeout: 8000 }).catch(() => {});
  }

  scrobble(ratingKey) {
    return request(this.uri + '/:/scrobble', {
      token: this.token, params: { identifier: 'com.plexapp.plugins.library', key: ratingKey },
    });
  }

  removeFromContinueWatching(ratingKey) {
    return request(this.uri + '/actions/removeFromContinueWatching', {
      method: 'PUT', token: this.token, params: { ratingKey },
    });
  }

  // rating: 0–10 (stars × 2), or -1 to clear.
  rate(ratingKey, rating) {
    return request(this.uri + '/:/rate', {
      method: 'PUT', token: this.token, params: { identifier: 'com.plexapp.plugins.library', key: ratingKey, rating },
    });
  }

  // Candidate matches for a movie or show (Fix match), best first.
  async matches(ratingKey, title, year) {
    const mc = await this.get('/library/metadata/' + ratingKey + '/matches', { manual: 1, title, year });
    return mc.SearchResult || [];
  }

  match(ratingKey, result) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/match', {
      method: 'PUT', token: this.token, params: { guid: result.guid, name: result.name, year: result.year },
    });
  }

  unscrobble(ratingKey) {
    return request(this.uri + '/:/unscrobble', {
      token: this.token, params: { identifier: 'com.plexapp.plugins.library', key: ratingKey },
    });
  }

  // HLS URL for content the TV can't direct play. Video is passed through when
  // possible; only the audio (e.g. DTS) or container gets converted.
  // maxBitrate (kbps) below the file's makes Plex convert the video too.
  // Without one (Original), send no caps at all: a 4K remux peaks well above
  // any cap we'd pick, and Plex then re-encodes the whole picture. Plex's own
  // Samsung profile converts HEVC to H.264 regardless, so uncapped requests
  // present as a generic client to get the video passed through.
  transcodeUrl(item, { session, offsetMs = 0, maxBitrate, resolution, remote = false, audioStreamID, subtitleStreamID, textSubtitles = false, mediaIndex = 0, partIndex = 0, audioChannels = 0 } = {}) {
    const extra = [
      'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264,hevc&audioCodec=aac,ac3,eac3)',
      'add-direct-play-profile(type=videoProfile&container=mp4,mkv&videoCodec=h264,hevc&audioCodec=aac,ac3,eac3)',
    ].concat(textSubtitles ? [
      // The chosen text subtitle comes as one ASS document beside the video
      // (subtitlesUrl) instead of being burned in.
      'add-transcode-target(type=subtitleProfile&context=all&protocol=http&container=ass&subtitleCodec=ass&replace=true)',
    ] : []).concat(audioChannels ? [
      // Settings → Playback → Audio channels: Plex downmixes anything wider.
      'add-limitation(scope=videoAudioCodec&scopeName=*&type=upperBound&name=audio.channels&value=' + audioChannels + '&replace=true)',
    ] : []).join('+');
    const capped = !!maxBitrate;
    return withQuery(this.uri + '/video/:/transcode/universal/start.m3u8', Object.assign({}, identity(), capped ? {} : { 'X-Plex-Platform': 'Generic' }, {
      path: '/library/metadata/' + item.ratingKey,
      mediaIndex, partIndex,
      protocol: 'hls', fastSeek: 1,
      directPlay: 0, directStream: 1, directStreamAudio: 1,
      offset: Math.floor(offsetMs / 1000),
      videoQuality: capped ? 100 : undefined, videoResolution: capped ? resolution : undefined, maxVideoBitrate: maxBitrate,
      subtitles: textSubtitles ? 'auto' : subtitleStreamID ? 'burn' : 'none', subtitleSize: 100,
      advancedSubtitles: textSubtitles ? 'text' : undefined,
      audioBoost: 100, location: remote ? 'wan' : 'lan', copyts: 1,
      session, 'X-Plex-Session-Identifier': session,
      'X-Plex-Client-Profile-Extra': extra,
      'X-Plex-Token': this.token,
    }));
  }

  // The text subtitle of a transcode started with textSubtitles. Same query,
  // so the server attaches it to the running session. It answers with one
  // response held open for the whole playback, adding Dialogue lines as the
  // video segments are fetched; times are the file's own. The part's
  // selected subtitle (selectStreams) decides the track.
  subtitlesUrl(startUrl) {
    return startUrl.replace('/start.m3u8', '/subtitles');
  }

  // Plain text from a server path (e.g. a lyrics stream).
  async text(path) {
    const res = await request(this.uri + path, { token: this.token, raw: true });
    return res.text();
  }

  // PMS 1.42+ rejects start.m3u8 unless a decision was made for the session
  // first. Plex reads the identity headers over the query, so the URL's
  // platform (Generic when uncapped) goes in the headers too.
  transcodeDecision(url) {
    const platform = /[?&]X-Plex-Platform=([^&]*)/.exec(url);
    return request(url.replace(/\/start\.(m3u8|mp3)/, '/decision'), {
      headers: platform ? { 'X-Plex-Platform': decodeURIComponent(platform[1]) } : undefined,
    });
  }

  // How fast this TV can pull a file from the server, in kbps: reads from the
  // middle of the part for up to `ms` or `bytes`, timed from the first byte.
  // 0 when it can't be measured.
  async linkSpeed(part, { ms = 2500, bytes = 8e6 } = {}) {
    if (typeof AbortController === 'undefined') return 0;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms + 5000);
    try {
      const from = Math.max(0, Math.floor((part.size || 0) / 2));
      const res = await fetch(this.url(part.key), { headers: { Range: 'bytes=' + from + '-' + (from + bytes - 1) }, signal: ctrl.signal });
      const reader = res.body.getReader();
      let got = 0;
      let t0 = 0;
      let now = 0;
      for (;;) {
        const chunk = await reader.read();
        now = performance.now();
        if (chunk.done) break;
        if (!t0) t0 = now; else got += chunk.value.length;
        if (now - t0 >= ms) break;
      }
      ctrl.abort();
      return now > t0 ? Math.round(got * 8 / (now - t0)) : 0;
    } catch (e) {
      return 0;
    } finally {
      clearTimeout(timer);
    }
  }

  // Selected audio/subtitle streams are stored per part on the server.
  selectStreams(partId, { audioStreamID, subtitleStreamID }) {
    return request(this.uri + '/library/parts/' + partId, {
      method: 'PUT', token: this.token,
      params: { audioStreamID, subtitleStreamID, allParts: 1 },
    }).catch(() => {});
  }

  // --- The admin's edits to a title, for everyone ---------------------------

  // The posters ('posters') or backgrounds ('arts') Plex has for a title,
  // from its agents and your own files; the one in use has selected.
  async artwork(ratingKey, list) {
    const mc = await this.get('/library/metadata/' + ratingKey + '/' + list);
    return mc.Metadata || [];
  }

  // Use that poster ('poster') or background ('art'); Plex keeps it.
  setArtwork(ratingKey, which, art) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/' + which, {
      method: 'PUT', token: this.token, params: { url: art.ratingKey || art.key }, raw: true, // answers with the path as text
    });
  }

  // Ask Plex to refresh this item's metadata and artwork immediately.
  refreshMetadata(ratingKey) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/refresh', {
      method: 'PUT', token: this.token, raw: true,
    });
  }

  // A title's own settings (a show's episode order and the like), read from
  // its details with includePreferences; /prefs is only for setting them.
  async titlePrefs(ratingKey) {
    const mc = await this.get('/library/metadata/' + ratingKey, { includePreferences: 1 });
    const m = (mc.Metadata || [])[0];
    return (m && m.Preferences && m.Preferences.Setting) || [];
  }

  setTitlePref(ratingKey, id, value) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/prefs', { method: 'PUT', token: this.token, params: { [id]: value }, raw: true });
  }

  // Plex fetches the title's details again (after its episode order changed).
  refreshTitle(ratingKey) {
    return request(this.uri + '/library/metadata/' + ratingKey + '/refresh', { method: 'PUT', token: this.token, raw: true });
  }

  // Deletes the title and its files (the server must allow media deletion).
  deleteTitle(ratingKey) {
    return request(this.uri + '/library/metadata/' + ratingKey, { method: 'DELETE', token: this.token, raw: true });
  }

  stopTranscode(session) {
    return request(this.uri + '/video/:/transcode/universal/stop', {
      token: this.token, params: { session }, timeout: 5000,
    }).catch(() => {});
  }

  // Fallback audio transcode when the browser/TV cannot direct-play a track.
  audioTranscodeUrl(item, { session, offset = 0 }) {
    const params = Object.assign({}, identity(), {
      path: item.key || ('/library/metadata/' + item.ratingKey),
      mediaIndex: 0, partIndex: 0, protocol: 'http', directPlay: 0, directStream: 1,
      musicBitrate: 320, maxAudioBitrate: 320, session, 'X-Plex-Token': this.token,
    });
    if (offset > 0) params.offset = Math.floor(offset);
    return withQuery(this.uri + '/music/:/transcode/universal/start.mp3', params);
  }
}
