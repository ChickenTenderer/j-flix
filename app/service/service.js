// Smart Hub Preview: the rows of tiles above the app in the TV's home bar.
// The app hands the tiles over in an app control ("preview" = JSON), with a
// "recipe" saying where they came from (the server, its token and each row's
// Plex key); this background service passes the tiles to Samsung's Preview
// API, keeps both, and replies with how that went.
// The system also starts it on its own (when J-FLIX is focused in the home
// bar). Then there's nothing new from the app, so the service fetches the
// rows from Plex itself (at most once a minute) and the tiles are up to date
// even when J-FLIX hasn't been opened since; J-FLIX's own rows (no Plex key)
// keep their last tiles.
// Tizen 6.0 provides webapis as a global in services; older guides load it
// with require('$WEBAPIS/webapis/webapis.js'). Tizen 10's service runtime has
// fetch and Node's fs.
var webapis = global.webapis || null;
var loadError = '';
if (!webapis) {
  try {
    webapis = require('$WEBAPIS/webapis/webapis.js');
  } catch (e) {
    loadError = 'webapis: ' + e.message;
  }
}

var TILES = 12;
var MIN_REFRESH_MS = 60000;
var devLog = '';

function log(msg) {
  if (!devLog || typeof fetch !== 'function') return;
  try {
    fetch(devLog, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify([{ t: Date.now(), level: 'log', msg: '[preview service] ' + msg }]) }).catch(function () {});
  } catch (e) {}
}

// --- What the service keeps between runs ---------------------------------
// The app's own data folder (the package's private one); a file per thing.
var DIRS = ['/opt/usr/home/owner/apps_rw/JFlixApp01/data', '/opt/usr/home/owner/apps_rw/JFlixApp01/shared/data'];
var fs = null;
try { fs = require('fs'); } catch (e) {}

function save(name, text) {
  if (!fs) return false;
  for (var i = 0; i < DIRS.length; i++) {
    try { fs.writeFileSync(DIRS[i] + '/' + name, text); return true; } catch (e) {}
  }
  return false;
}

function load(name) {
  if (!fs) return null;
  for (var i = 0; i < DIRS.length; i++) {
    try { return fs.readFileSync(DIRS[i] + '/' + name, 'utf8'); } catch (e) {}
  }
  return null;
}

function finish(req, status) {
  log(status);
  try {
    if (req) req.replyResult([new tizen.ApplicationControlData('status', [status])]);
  } catch (e) {}
  setTimeout(function () {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) {}
  }, 500);
}

function publish(req, json, after) {
  if (!webapis || !webapis.preview) { finish(req, 'no preview API ' + loadError); return; }
  try {
    webapis.preview.setPreviewData(json,
      function () { if (after) after(); finish(req, 'ok'); },
      function (e) { finish(req, 'failed ' + (e && (e.name + ' ' + e.message))); });
  } catch (e) {
    finish(req, 'exception ' + e.message);
  }
}

// --- Fetching the rows again (as platform/preview.js makes them) ----------

function image(r, path, w, h) {
  if (!path) return '';
  return r.uri + '/photo/:/transcode?width=' + w + '&height=' + h + '&minSize=1&upscale=1&quality=85&format=jpeg&url=' +
    encodeURIComponent(path) + '&X-Plex-Token=' + encodeURIComponent(r.token);
}

function tile(r, item, play) {
  var ep = item.type === 'episode';
  var poster = r.poster;
  return {
    title: ep ? item.grandparentTitle : item.title,
    subtitle: ep ? 'S' + item.parentIndex + ' · E' + item.index + (poster ? '' : '  ' + item.title) : String(item.year || ''),
    image_url: poster ? image(r, ep ? item.grandparentThumb || item.thumb : item.thumb, 400, 600)
      : image(r, ep ? item.thumb : item.art || item.thumb, 640, 360),
    image_ratio: poster ? '2by3' : '16by9',
    action_data: JSON.stringify({ ratingKey: item.ratingKey, play: play }),
    is_playable: false,
  };
}

function fetchRow(r, sec) {
  var url = r.uri + sec.key + (sec.key.indexOf('?') < 0 ? '?' : '&') + 'X-Plex-Container-Start=0&X-Plex-Container-Size=' + TILES;
  return fetch(url, { headers: { Accept: 'application/json', 'X-Plex-Token': r.token } })
    .then(function (res) { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
    .then(function (json) {
      var mc = json.MediaContainer || {};
      var items = mc.Metadata || ((mc.Hub || [])[0] || {}).Metadata || [];
      return items.slice(0, TILES).map(function (it) { return tile(r, it, sec.play); });
    });
}

function refresh(req) {
  var r = null;
  var before = null;
  try { r = JSON.parse(load('recipe.json') || 'null'); } catch (e) {}
  try { before = JSON.parse(load('tiles.json') || 'null'); } catch (e) {}
  if (!r || !r.sections || typeof fetch !== 'function') { finish(req, 'nothing to publish'); return; }
  devLog = r.devLog || '';
  var at = Number(load('refreshed') || 0);
  if (Date.now() - at < MIN_REFRESH_MS) { finish(req, 'fresh enough'); return; }
  var old = {};
  ((before && before.sections) || []).forEach(function (s) { old[s.title] = s.tiles; });
  Promise.all(r.sections.map(function (sec) {
    if (!sec.key) return Promise.resolve({ title: sec.title, tiles: old[sec.title] || [] });
    return fetchRow(r, sec).then(function (tiles) { return { title: sec.title, tiles: tiles }; },
      function (e) { log(sec.title + ' failed: ' + e.message); return { title: sec.title, tiles: old[sec.title] || [] }; });
  })).then(function (sections) {
    sections = sections.filter(function (s) { return s.tiles.length; });
    if (!sections.length) { finish(req, 'nothing fetched'); return; }
    var json = JSON.stringify({ sections: sections });
    save('refreshed', String(Date.now()));
    if (before && JSON.stringify(before) === json) { finish(req, 'unchanged'); return; }
    publish(req, json, function () {
      save('tiles.json', json);
      log('refreshed ' + sections.map(function (s) { return s.title + ' ' + s.tiles.length; }).join(', '));
    });
  });
}

module.exports.onStart = function () {};

module.exports.onRequest = function () {
  var req = null;
  var json = null;
  var recipe = null;
  try {
    req = tizen.application.getCurrentApplication().getRequestedAppControl();
    (req && req.appControl.data || []).forEach(function (d) {
      if (d.key === 'preview') json = d.value[0];
      if (d.key === 'recipe') recipe = d.value[0];
    });
  } catch (e) {}
  if (recipe) {
    try { devLog = JSON.parse(recipe).devLog || ''; } catch (e) {}
    if (!save('recipe.json', recipe)) log('couldn\'t keep the recipe');
  }
  // Started by the system (J-FLIX focused in the home bar): fetch the rows again.
  if (!json) { refresh(req); return; }
  publish(req, json, function () {
    save('tiles.json', json);
    save('refreshed', String(Date.now()));
  });
};

module.exports.onExit = function () {};
