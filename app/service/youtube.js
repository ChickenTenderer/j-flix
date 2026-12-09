// Serves J-FLIX's YouTube player page (yt.html) on http://127.0.0.1:PORT, for
// season recaps (js/ui/youtube.js). J-FLIX runs from a local file, and
// YouTube's embedded player won't play without a website to name (error 153);
// a page from this address is one. The page holds the player and passes
// messages both ways, so J-FLIX drives it as if it held the player itself.
// J-FLIX starts this service just before it shows the page and waits for its
// "ready" reply. Once the page has loaded, the player only talks to YouTube,
// so the service quits a minute after its last request.
var PORT = 41817;
var IDLE_MS = 60000;

// The page itself is the app's yt.html (shared with a desktop browser); read
// once, from the first place it's found.
var PAGE = null;
function page() {
  if (PAGE) return PAGE;
  var fs = require('fs');
  var tries = [];
  try { tries.push(require('path').join(__dirname, '..', 'yt.html')); } catch (e) {}
  tries.push('/opt/usr/apps/JFlixApp01/res/wgt/yt.html');
  for (var i = 0; i < tries.length; i++) {
    try { PAGE = fs.readFileSync(tries[i], 'utf8'); return PAGE; } catch (e) {}
  }
  throw new Error('yt.html not found in ' + tries.join(', '));
}

var server = null;
var listening = false;
var idleTimer = null;

function quitLater() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(function () {
    try { if (server) server.close(); } catch (e) {}
    try { tizen.application.getCurrentApplication().exit(); } catch (e) {}
  }, IDLE_MS);
}

function reply(req, status) {
  try { if (req) req.replyResult([new tizen.ApplicationControlData('status', [status])]); } catch (e) {}
}

function start(done) {
  if (listening) { done('ready ' + PORT); return; }
  var http;
  try { http = require('http'); page(); } catch (e) { done('failed ' + e.message); return; }
  server = http.createServer(function (rq, rs) {
    quitLater();
    if (rq.url.indexOf('/yt.html') === 0) {
      rs.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      rs.end(page());
    } else {
      rs.writeHead(404);
      rs.end();
    }
  });
  server.on('error', function (e) {
    // Still running from the last recap (another instance of this service).
    if (e.code === 'EADDRINUSE') { listening = true; done('ready ' + PORT); return; }
    done('failed ' + e.code + ' ' + e.message);
  });
  server.listen(PORT, '127.0.0.1', function () { listening = true; done('ready ' + PORT); });
}

module.exports.onStart = function () {};

module.exports.onRequest = function () {
  var req = null;
  try { req = tizen.application.getCurrentApplication().getRequestedAppControl(); } catch (e) {}
  quitLater();
  start(function (status) { reply(req, status); });
};

module.exports.onExit = function () {
  try { if (server) server.close(); } catch (e) {}
};
