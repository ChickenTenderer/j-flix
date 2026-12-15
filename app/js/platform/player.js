// Video backend: Samsung AVPlay (hardware decode, plays straight to the video
// plane under the web layer) on the TV, <video> in a desktop browser.
//
// listener: { onTime(ms), onBuffering(bool), onEnd(), onError(msg), onSubtitle(text, durationMs) }
import { setAvplayActive } from '../ui/sfx.js';

function avplayBackend(container, listener) {
  const av = webapis.avplay;
  const obj = document.createElement('object');
  obj.type = 'application/avplayer';
  obj.className = 'av-object';
  container.appendChild(obj);
  let opened = false;
  let silenced = false; // subtitles turned off (AVPlay still reports the track it was on)

  const api = {
    // aspect: display aspect ratio for anamorphic files, whose pixel aspect
    // AVPlay ignores; the picture is then fitted into a rect of that shape.
    // display: 'fit' keeps the picture's shape; 'stretch' fills the screen.
    open(url, { uhd = false, aspect = 0, display = 'fit' } = {}) {
      api.close();
      silenced = false;
      av.open(url);
      opened = true;
      setAvplayActive(true);
      api.lastAspect = aspect;
      api.setDisplay(display);
      if (uhd) {
        try { av.setStreamingProperty('SET_MODE_4K', 'TRUE'); } catch (e) { /* not a UHD panel */ }
      }
      // HLS adaptive streams (such as Discover trailers): start on the top rung
      // rather than ramping up from the lowest bitrate.
      const hls = /m3u8|\/hls\//i.test(url || '');
      if (hls) {
        try { av.setStreamingProperty('ADAPTIVE_INFO', 'STARTBITRATE=HIGHEST'); } catch (e) { /* not adaptive */ }
      } else {
        // Direct play: start once a couple of seconds are in, not the TV's
        // longer default, so the first frame comes sooner. (Converted
        // streams keep the default: their segments arrive in bursts.)
        try { av.setBufferingParam('PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_SIZE_IN_SECOND', 2); } catch (e) { /* older TVs keep their default */ }
      }
      api._listen();
    },
    // Fit: the picture at its shape (anamorphic files at their real one),
    // black bars around it. Stretch: the whole screen. (No zoom: AVPlay
    // refuses a rect larger than the screen.) Works while playing.
    setDisplay(display) {
      if (!opened) return;
      const aspect = api.lastAspect;
      if (display === 'stretch') {
        av.setDisplayRect(0, 0, 1920, 1080);
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN');
      } else if (aspect) {
        const w = aspect > 16 / 9 ? 1920 : Math.round(1080 * aspect);
        const hh = aspect > 16 / 9 ? Math.round(1920 / aspect) : 1080;
        av.setDisplayRect(Math.round((1920 - w) / 2), Math.round((1080 - hh) / 2), w, hh);
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN');
      } else {
        av.setDisplayRect(0, 0, 1920, 1080);
        av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
      }
    },
    _listen() {
      av.setListener({
        onbufferingstart: () => listener.onBuffering(true),
        onbufferingprogress: () => {},
        onbufferingcomplete: () => listener.onBuffering(false),
        oncurrentplaytime: ms => listener.onTime(ms),
        onstreamcompleted: () => listener.onEnd(),
        onerror: e => listener.onError(String(e)),
        onevent: () => {},
        // AVPlay ends embedded subtitle text with a NUL, which the TV can draw as a box.
        onsubtitlechange: (duration, text) => listener.onSubtitle(String(text || '').replace(/\u0000/g, ''), Number(duration)),
        ondrmevent: () => {},
      });
    },
    prepare() {
      return new Promise((resolve, reject) => av.prepareAsync(resolve, e => reject(new Error(String(e && e.name || e)))));
    },
    play() { av.play(); },
    pause() { av.pause(); },
    seek(ms) {
      return new Promise((resolve, reject) => av.seekTo(Math.max(0, Math.floor(ms)), resolve, e => reject(new Error(String(e && e.name || e)))));
    },
    time() {
      try { return av.getCurrentTime(); } catch (e) { return 0; }
    },
    tracks() {
      let info = [];
      try { info = av.getTotalTrackInfo() || []; } catch (e) {}
      return {
        audio: info.filter(t => t.type === 'AUDIO').map(t => t.index),
        text: info.filter(t => t.type === 'TEXT').map(t => t.index),
      };
    },
    selectAudio(avIndex) {
      try { av.setSelectTrack('AUDIO', avIndex); return true; } catch (e) { return false; }
    },
    // The AUDIO or TEXT track AVPlay is on (its index), or null (for TEXT,
    // also while subtitles are off).
    current(type) {
      if (type === 'TEXT' && silenced) return null;
      try {
        const a = (av.getCurrentStreamInfo() || []).find(t => t.type === type);
        return a ? a.index : null;
      } catch (e) { return null; }
    },
    selectText(avIndex) {
      try {
        if (avIndex == null) { av.setSilentSubtitle(true); silenced = true; return true; }
        av.setSelectTrack('TEXT', avIndex);
        av.setSilentSubtitle(false);
        silenced = false;
        return true;
      } catch (e) { return false; }
    },
    // Shifts embedded text subtitles; positive is later.
    setSubtitleDelay(ms) { try { av.setSubtitlePosition(Math.round(ms)); } catch (e) {} },
    suspend() { try { av.suspend(); } catch (e) {} },
    restore() { try { av.restore(); } catch (e) {} },
    close() {
      if (!opened) return;
      opened = false;
      setAvplayActive(false);
      try { av.stop(); } catch (e) {}
      try { av.close(); } catch (e) {}
    },
    destroy() {
      api.close();
      if (obj.parentNode) obj.parentNode.removeChild(obj);
    },
  };
  return api;
}

function videoBackend(container, listener) {
  const v = document.createElement('video');
  v.className = 'av-object';
  // Black around a letterboxed picture, as the TV's video plane draws it
  // (otherwise the page's background shows through in the browser).
  v.style.background = '#000';
  container.appendChild(v);
  v.addEventListener('timeupdate', () => listener.onTime(v.currentTime * 1000));
  v.addEventListener('waiting', () => listener.onBuffering(true));
  v.addEventListener('playing', () => listener.onBuffering(false));
  v.addEventListener('ended', () => listener.onEnd());
  v.addEventListener('error', () => listener.onError('video error ' + (v.error && v.error.code)));
  return {
    open(url, { display = 'fit' } = {}) { v.src = url; this.setDisplay(display); },
    setDisplay(display) { v.style.objectFit = display === 'stretch' ? 'fill' : 'contain'; },
    prepare() {
      return new Promise((resolve, reject) => {
        v.addEventListener('loadedmetadata', resolve, { once: true });
        v.addEventListener('error', () => reject(new Error('load failed')), { once: true });
        v.load();
      });
    },
    play() { v.play(); },
    pause() { v.pause(); },
    seek(ms) { v.currentTime = ms / 1000; return Promise.resolve(); },
    time() { return v.currentTime * 1000; },
    tracks() { return { audio: [], text: [] }; },
    selectAudio() { return false; },
    current() { return null; },
    selectText() { return false; },
    setSubtitleDelay() {},
    suspend() {},
    restore() {},
    close() { v.removeAttribute('src'); v.load(); },
    destroy() { v.removeAttribute('src'); if (v.parentNode) v.parentNode.removeChild(v); },
  };
}

export function createPlayer(container, listener) {
  if (typeof webapis !== 'undefined' && webapis.avplay) return avplayBackend(container, listener);
  return videoBackend(container, listener);
}
