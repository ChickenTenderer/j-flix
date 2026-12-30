// Horizontal, virtualized row. The focused tile stays in the first place and
// the track slides under it (Settings → Appearance → Row focus: or focus moves right
// until the middle, the track slides under it there, and near the end the
// track stops and the ring moves on to the last tile). Every move is compositor-only transforms; the ring never repaints.
// more: { onSelect } adds a "View all" tile after the last item.
import { h, setText, setTransform, toggleClass } from '../util/dom.js';
import { arrowRight } from './icons.js';
import { createTile, fillTile, KINDS } from './tile.js';
import { W } from '../util/screen.js';
import { magnify, magnifySpread } from './focusfx.js';
import { pref } from '../util/prefs.js';
import { holdJump } from '../input.js';
import { setActiveItem } from '../plex/discover.js';

const GAP = 28;
const LEFT = 102;
const RIGHT = 102;   // the last tile stops this far from the right edge
const MUSIC_TYPES = { artist: 1, album: 1, track: 1 };
const isMusicRow = list => list && list.length && list.every(it => it && MUSIC_TYPES[it.type]);

export class Row {
  constructor({ title, kind = 'poster', size, items = [], caption = false, onFocus, onSelect, more = null, held = false }) {
    this.kind = kind;
    this.held = held; // drawn later (paint): its posters don't compete with the rows on screen
    this.size = size || (kind === 'poster' && isMusicRow(items) ? { w: 240, h: 240 } : KINDS[kind]); // square for music artists/albums/tracks
    this.step = this.size.w + GAP;
    this.items = items;
    this.index = 0;
    this.scroll = 0;
    this.more = more;
    this.spread = magnifySpread(kind);
    this.active = false;
    this.onFocus = onFocus;
    this.onSelect = onSelect;

    this.el = h('section', 'row row-' + kind);
    this.titleEl = h('h2', 'row-title', this.el);
    setText(this.titleEl, title || '');
    const clip = h('div', 'row-clip', this.el);
    this.track = h('div', 'row-track', clip);
    this.track.style.left = LEFT + 'px';
    this.ring = h('div', 'ring', clip);
    this.ring.style.left = (LEFT - 8) + 'px';
    this.viewW = W - LEFT - RIGHT;
    this.ring.style.width = (this.size.w + 16) + 'px';
    this.ring.style.height = (this.size.h + 16) + 'px';

    this.captionH = caption ? 70 : 0;
    clip.style.height = (this.size.h + this.captionH + 24) + 'px';
    // Pop and Magnify grow the focused poster 10%: room under it, or it
    // reaches the next row's title.
    const grows = pref('focusStyle') === 'pop' || pref('focusStyle') === 'magnify';
    this.height = (title ? 52 : 0) + this.size.h + this.captionH + 40 + (grows ? 20 : 0);

    // Enough tiles to cover the screen edge to edge, plus one on each side.
    this.poolSize = Math.ceil(W / this.step) + 3;
    this.pool = [];
    for (let i = 0; i < this.poolSize; i++) {
      const tile = createTile(kind, { caption, size: this.size });
      tile.index = -1;
      this.track.appendChild(tile.el);
      this.pool.push(tile);
    }
    if (more) {
      this.moreTile = h('div', 'tile tile-' + kind + ' tile-more', this.track);
      const frame = h('div', 'tile-frame', this.moreTile);
      frame.style.width = this.size.w + 'px';
      frame.style.height = this.size.h + 'px';
      const inner = h('div', 'more-inner', frame);
      inner.innerHTML = arrowRight;
      h('div', 'more-label', inner).textContent = 'View all';
      this.moreFx = { el: this.moreTile };
    }
    if (!this.held) this.render();
  }

  // A held row draws nothing until paint() is called.
  paint() {
    if (!this.held) return;
    this.held = false;
    this.render();
  }

  setItems(items, keepKey) {
    this.items = items;
    if (keepKey) {
      const i = items.findIndex(it => it.ratingKey === keepKey);
      this.index = i >= 0 ? i : Math.min(this.index, this.count() - 1);
    } else {
      this.index = Math.min(this.index, Math.max(0, this.count() - 1));
    }
    for (const t of this.pool) { t.index = -1; t.item = undefined; }
    this.render();
  }

  setTitle(title) {
    setText(this.titleEl, title);
  }

  // Items plus the View all tile.
  count() {
    return this.items.length + (this.more && this.items.length ? 1 : 0);
  }

  // The focused item; null on View all or a wireframe placeholder.
  current() {
    const it = this.items[this.index];
    return it && !it.placeholder ? it : null;
  }

  currentEl() {
    const tile = this.pool[this.index % this.poolSize];
    return tile && tile.index === this.index ? tile.frame : null;
  }

  // What the page should show for the focus: on View all, the last title.
  shown() {
    return this.items[Math.min(this.index, this.items.length - 1)] || null;
  }

  onMore() {
    return !!this.more && this.index === this.items.length;
  }

  setActive(on) {
    this.active = on;
    toggleClass(this.el, 'active', on);
    const tile = this.pool[this.index % this.poolSize];
    if (tile && tile.index === this.index) magnify(tile, 0, on); // its title scrolls only now
    if (on) setActiveItem(this.current());
  }

  focusIndex(i) {
    if (!this.items.length) return;
    this.index = Math.max(0, Math.min(this.count() - 1, i));
    this.render();
    if (this.active) setActiveItem(this.current());
    if (this.onFocus) this.onFocus(this.shown(), this);
  }

  // Returns false at the edges so the parent can decide what to do.
  move(dx) {
    // Held a while: five at a time, stopping at either end.
    const k = holdJump(5);
    let next = this.index + dx * k;
    if (k > 1) next = Math.max(0, Math.min(this.count() - 1, next));
    if (next < 0 || next >= this.count() || next === this.index) return false;
    this.index = next;
    this.render();
    if (this.active) setActiveItem(this.current());
    if (this.onFocus) this.onFocus(this.shown(), this);
    return true;
  }

  select() {
    if (this.onMore()) this.more.onSelect();
    else if (this.onSelect && this.current()) this.onSelect(this.current(), this);
  }

  render() {
    if (this.held) return;
    const n = this.count();
    const x = this.index * this.step;
    // Settings → Appearance → Row focus: 'left' (as Plex's own apps) keeps the
    // focused tile in the first place, the row sliding under it, so moving
    // between rows lands in the same spot; 'middle' keeps it centred, except
    // near either end.
    const maxScroll = Math.max(0, n * this.step - GAP - this.viewW);
    const centre = Math.round((this.viewW - this.size.w) / 2);
    this.scroll = pref('rowFocus') === 'left' ? x : Math.max(0, Math.min(maxScroll, x - centre));
    // Tiles from the screen's left edge to its right edge.
    const first = Math.max(0, Math.floor((this.scroll - LEFT) / this.step));
    const last = Math.min(this.items.length, first + this.poolSize);
    for (let i = first; i < last; i++) {
      const tile = this.pool[i % this.poolSize];
      if (tile.index !== i) {
        tile.index = i;
        setTransform(tile.el, 'translateX(' + i * this.step + 'px)');
        tile.el.style.visibility = '';
      }
      fillTile(tile, this.items[i]);
      const d = Math.abs(i - this.index);
      magnify(tile, d <= this.spread ? d : -1, this.active);
    }
    // Slots not covering any item this frame.
    for (const tile of this.pool) {
      if (tile.index < first || tile.index >= last) {
        tile.index = -1;
        tile.el.style.visibility = 'hidden';
      }
    }
    if (this.moreTile) {
      const at = this.items.length;
      this.moreTile.style.visibility = at ? '' : 'hidden';
      setTransform(this.moreTile, 'translateX(' + at * this.step + 'px)');
      const d = Math.abs(at - this.index);
      magnify(this.moreFx, d <= this.spread ? d : -1);
    }
    setTransform(this.track, 'translateX(' + (-this.scroll) + 'px)');
    setTransform(this.ring, 'translateX(' + (x - this.scroll) + 'px)');
  }
}
