// A show's episode scores on its own page (Ratings, beside Play): a line per
// season, a small box per episode, the season's average at the end. The
// better the score, the more of the accent colour; the best is outlined. Only
// to look at: focus stays on the page. IMDb's scores, unless Plex has them
// for few of the episodes: then the source most of them have one from.
import { h, setText, toggleClass } from '../util/dom.js';
import { serverOf } from '../session.js';
import { ratings } from '../util/format.js';
import { W } from '../util/screen.js';
import * as icons from './icons.js';
import { error, warn } from '../util/log.js';

const LEFT = 1044;        // just right of the 900px synopsis (at 102px)
const SIDE = 102;
const PAD = 20;
const NAME_W = 50;
const AVG_W = 68;
const HEAD_H = 62;        // heading and the episode numbers
const FEWEST = 3;         // scored episodes a season needs to be called the best
const MIN_CELL = 29;      // narrower than this, a long season goes on to another line
const MIN_TEXT = 18;      // lower lines than this are colours only
const BATCH = 40;         // episodes asked for at a time
const IMDB = 'imdb://image.rating';

// [image, score] pairs an episode carries: all of them in its full record,
// only the library's chosen source in a list.
const scoresOf = ep => (ep.Rating || []).map(r => [r.image, Number(r.value)])
  .concat([[ep.ratingImage, ep.rating], [ep.audienceRatingImage, ep.audienceRating]]).filter(p => p[0] && p[1] > 0);

const shade = v => (!v ? 'none' : v >= 9 ? '5' : v >= 8.3 ? '4' : v >= 7.6 ? '3' : v >= 6.8 ? '2' : '1');

export function RatingGrid(parent, show) {
  const el = h('div', 'rating-grid', parent);
  const head = h('div', 'rg-head', el);
  const body = h('div', 'rg-body', el);
  let alive = true;
  let spot = null; // { row, above, clear }: see fit
  let data = null; // { image, seasons: [{ index, eps, avg }], best, bestSeason }

  const textOf = v => { const r = ratings({ Rating: [{ image: data.image, value: v }] })[0]; return r ? r.text : v.toFixed(1); };
  const short = v => textOf(v).replace('%', '');
  const scoreOf = ep => { const p = scoresOf(ep).find(x => x[0] === data.image); return p ? p[1] : 0; };

  function read(eps) {
    const counts = {};
    eps.forEach(e => new Set(scoresOf(e).map(p => p[0])).forEach(i => { counts[i] = (counts[i] || 0) + 1; }));
    const most = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || '';
    data = { image: counts[IMDB] >= counts[most] / 2 ? IMDB : most, seasons: [], best: null, bestSeason: null };
    if (!data.image) return;
    const by = {};
    eps.forEach(e => { const i = e.parentIndex || 0; (by[i] = by[i] || { index: i, eps: [], avg: 0, scored: 0 }).eps.push(e); });
    // Specials after the last season, as on the page; never the best of anything.
    data.seasons = Object.keys(by).map(k => by[k]).sort((a, b) => (a.index || 1e9) - (b.index || 1e9));
    data.seasons.forEach(s => {
      const scored = s.eps.map(scoreOf).filter(Boolean);
      s.scored = scored.length;
      s.avg = scored.length ? scored.reduce((n, v) => n + v, 0) / scored.length : 0;
    });
    const real = data.seasons.filter(s => s.index > 0);
    real.forEach(s => s.eps.forEach(e => { if (scoreOf(e) > (data.best ? scoreOf(data.best) : 0)) data.best = e; }));
    if (real.length > 1) data.bestSeason = real.filter(s => s.scored >= FEWEST).reduce((a, s) => (s.avg > (a ? a.avg : 0) ? s : a), null);
  }

  // On the buttons' row, or just above it when it would cover them.
  function place() {
    if (!spot) return;
    draw(LEFT >= spot.clear ? spot.row : spot.above);
  }

  // bottom: where its lower edge goes, from the top of the page.
  function draw(bottom) {
    el.style.bottom = 'calc(var(--H) - ' + bottom + 'px)';
    if (!data) return;
    body.innerHTML = '';
    head.innerHTML = '';
    if (!data.image) { setText(head, 'No ratings for its episodes yet.'); return; }
    const icon = ratings({ Rating: [{ image: data.image, value: 1 }] })[0];
    if (icon) h('img', '', head).src = 'img/ratings/' + icon.icon + '.png';
    h('span', '', head).textContent = 'Episode ratings';

    // As wide as the space right of the synopsis, as tall as up to the top.
    const wide = W - LEFT - SIDE - PAD * 2 - NAME_W - AVG_W;
    const longest = Math.max(...data.seasons.map(s => s.eps.length));
    const perLine = Math.min(longest, Math.floor(wide / MIN_CELL));
    const cellW = Math.min(46, Math.floor(wide / perLine));
    const lines = data.seasons.reduce((n, s) => n + Math.ceil(s.eps.length / perLine), 0);
    const lineH = Math.max(8, Math.min(34, Math.floor((bottom - 120 - HEAD_H - PAD * 2) / lines)));
    const hasText = lineH >= MIN_TEXT;
    el.style.setProperty('--rg-w', cellW + 'px');
    el.style.setProperty('--rg-h', lineH + 'px');
    el.style.setProperty('--rg-font', Math.min(17, lineH - 6, Math.floor(cellW * 0.5)) + 'px');
    // A minimum for the heading, so a one-episode season doesn't squash it.
    el.style.width = Math.max(300, NAME_W + AVG_W + cellW * perLine) + PAD * 2 + 'px';

    const nums = h('div', 'rg-line rg-nums', body);
    h('i', 'rg-name', nums);
    for (let i = 1; i <= perLine; i++) h('i', 'rg-cell', nums).textContent = longest > perLine ? '' : i;
    data.seasons.forEach(s => {
      for (let from = 0; from < s.eps.length; from += perLine) {
        const line = h('div', 'rg-line', body);
        h('i', 'rg-name', line).textContent = from || !hasText ? '' : s.index ? 'S' + s.index : 'SP';
        s.eps.slice(from, from + perLine).forEach(e => {
          const v = scoreOf(e);
          const cell = h('i', 'rg-cell rg-' + shade(v) + (e === data.best ? ' rg-top' : ''), line);
          const box = h('b', '', cell);
          if (hasText) h('span', '', box).textContent = v ? short(v) : '–';
        });
        if (from || !s.avg || !hasText) continue;
        const avg = h('i', 'rg-avg' + (s === data.bestSeason ? ' rg-avg-top' : ''), line);
        if (s === data.bestSeason) avg.innerHTML = icons.star;
        h('span', '', avg).textContent = textOf(s.avg);
      }
    });
  }

  // The list has one source's score for each; the full records have IMDb's.
  async function load() {
    const srv = serverOf(show);
    const eps = await srv.allLeaves(show.ratingKey);
    const byKey = {};
    eps.forEach(e => { byKey[e.ratingKey] = e; });
    const keys = Object.keys(byKey);
    const next = async () => {
      while (alive && keys.length) {
        const full = await srv.ratingsBatch(keys.splice(0, BATCH)).catch(e => { warn('episode scores failed', e.message); return []; });
        full.forEach(m => { if (byKey[m.ratingKey]) byKey[m.ratingKey].Rating = m.Rating; });
      }
    };
    await Promise.all([next(), next(), next()]);
    if (!alive) return;
    read(eps);
    place();
    el.classList.add('ready');
  }
  load().catch(e => {
    error('episode ratings failed', e);
    if (alive) { setText(head, 'Couldn\'t load the ratings.'); el.classList.add('ready'); }
  });

  return {
    // row: the lower edge of the page's buttons; above: just over them;
    // clear: where they end, from the left. Drawn again only on a change.
    fit(to) {
      if (spot && spot.row === to.row && spot.above === to.above && spot.clear === to.clear) return;
      spot = to;
      place();
    },
    setOpen(on) { toggleClass(el, 'open', on); },
    destroy() { alive = false; if (el.parentNode) el.parentNode.removeChild(el); },
  };
}
