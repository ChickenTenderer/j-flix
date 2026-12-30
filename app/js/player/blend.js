// Song blending (Settings → Playback → Blend songs): the end of a song fades
// out while the next fades in. The TV has one audio pipeline, and a second
// <audio> element would pause the first, so the ending is fetched ahead as a
// short MP3, decoded, and played by Web Audio while the one <audio> element
// goes on to the next song.
import { uuid } from '../util/format.js';
import { log, warn } from '../util/log.js';

const AHEAD = 20;    // seconds before the fade that the ending is fetched
const SHORTEST = 2;  // an ending with less than this left isn't worth fading

export function createBlend(audio) {
  let ctx = null;
  let tail = null;    // { gen, start, buffer }: the ending, from `start` seconds in
  let asked = -1;     // the song (openGen) the ending was asked for
  let source = null;  // the ending while it plays
  let timer = 0;
  let fadeIn = 0;     // seconds the current song fades in over; 0: at full volume

  function stop() {
    clearInterval(timer);
    timer = 0;
    fadeIn = 0;
    audio.volume = 1;
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = null;
    }
  }

  async function fetchTail(srv, track, gen, start) {
    asked = gen;
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return;
      if (!ctx) ctx = new Ctor();
      const url = srv.audioTranscodeUrl(track, { session: uuid(), offset: start });
      await srv.transcodeDecision(url).catch(() => {}); // as for playback: the start says if it can't
      const res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      if (asked === gen) tail = { gen, start, buffer };
    } catch (e) {
      warn('song ending not fetched, no blend', e.message);
    }
  }

  return {
    stop,
    // Called as a song plays. True when it's time to go to the next one: the
    // ending is then already playing, and fading, on its own.
    tick({ srv, track, gen, now, length, seconds }) {
      // Short songs: no more than a third of them.
      const fade = Math.min(seconds, Math.floor(length / 3));
      const left = length - now;
      if (fade < SHORTEST || left > fade + AHEAD) return false;
      if (asked !== gen) { fetchTail(srv, track, gen, Math.max(0, Math.floor(length - fade) - 1)); return false; }
      if (!tail || tail.gen !== gen || left > fade || left < SHORTEST) return false;
      const at = now - tail.start;
      const rest = tail.buffer.duration - at;
      if (at < 0 || rest < SHORTEST) return false;
      stop();
      const gain = ctx.createGain();
      const curve = new Float32Array(32);
      for (let i = 0; i < curve.length; i++) curve[i] = Math.cos(i / (curve.length - 1) * Math.PI / 2);
      gain.gain.setValueCurveAtTime(curve, ctx.currentTime, rest);
      gain.connect(ctx.destination);
      source = ctx.createBufferSource();
      source.buffer = tail.buffer;
      source.connect(gain);
      source.onended = () => { source = null; };
      if (ctx.state === 'suspended') ctx.resume().catch(e => warn('blend resume failed', e.message));
      source.start(0, at);
      tail = null;
      log('blending songs over ' + rest.toFixed(1) + 's');
      return true;
    },
    // The next song, from silence; called just before it's loaded. Follows its
    // own clock, so a pause or a slow start holds the fade too, and waits for
    // the element to drop the song before (silent until then).
    fadeIn(seconds, length) {
      fadeIn = Math.min(seconds, Math.max(1, length / 3));
      audio.volume = 0;
      let isNew = false;
      audio.addEventListener('emptied', () => { isNew = true; }, { once: true });
      timer = setInterval(() => {
        if (!isNew) return;
        const t = Math.min(1, audio.currentTime / fadeIn);
        audio.volume = Math.sin(t * Math.PI / 2);
        if (t >= 1) { clearInterval(timer); timer = 0; fadeIn = 0; audio.volume = 1; }
      }, 80);
    },
    pause() { if (ctx && source) ctx.suspend().catch(e => warn('blend pause failed', e.message)); },
    resume() { if (ctx && source) ctx.resume().catch(e => warn('blend resume failed', e.message)); },
    destroy() {
      stop();
      asked = -1;
      tail = null;
      if (ctx) ctx.close().catch(e => warn('blend close failed', e.message));
      ctx = null;
    },
  };
}
