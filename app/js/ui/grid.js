// Vertical, virtualized poster grid for whole libraries.
// Each row is its own compositor layer, so scrolling only re-rasterizes the one
// row that gets recycled with new posters. The track moves by transform; the
// focus ring moves horizontally on its own layer.
import { h, setTransform, toggleClass } from '../util/dom.js';
import { createTile, fillTile, KINDS } from './tile.js';
import { magnify } from './focusfx.js';
import { setActiveItem } from '../plex/discover.js';
import { holdJump } from '../input.js';

const PAD = 40;

export class Grid {
  // size overrides the kind's tile size (libraries fit tiles to their column count).
  constructor({ cols = 7, kind = 'grid', size = KINDS[kind], gapX = 41, gapY = 28, captionH = 70, top = 0, height = 1080, noScroll = false, getItem, total = 0, onFocus, onSelect, onNeed }) {
    this.cols = cols;
    this.noScroll = noScroll;
    // Magnify grows only the focused poster in a grid: spreading to the
    // neighbours, up and down as well, set a dozen posters moving at once.
    this.spread = 0;
    this.size = size;
    this.stepX = this.size.w + gapX;
    this.stepY = this.size.h + captionH + gapY;
    this.getItem = getItem;
    this.total = total;
    this.onFocus = onFocus;
    this.onSelect = onSelect;
    this.onNeed = onNeed;
    this.index = 0;
    this.scrollRow = 0;
    this.active = true;

    // The box reaches PAD past the tiles on every side, so the focus ring's
    // glow isn't clipped square at the edges (CSS offsets the track by PAD).
    this.el = h('div', 'grid grid-' + kind);
    this.el.style.top = (top - PAD) + 'px';
    this.el.style.height = (height + 2 * PAD) + 'px';
    this.track = h('div', 'grid-track', this.el);
    // The ring's position is on its holder, so the ring's own transform is free
    // for focus styles.
    this.ringPos = h('div', 'ring-pos', this.track);
    this.ring = h('div', 'ring on', this.ringPos);
    this.ring.style.width = (this.size.w + 16) + 'px';
    this.ring.style.height = (this.size.h + 16) + 'px';

    this.visibleRows = Math.ceil(height / this.stepY) + 1;
    this.poolRows = this.visibleRows + 2;
    this.rows = [];
    for (let r = 0; r < this.poolRows; r++) {
      const rowEl = h('div', 'grid-row', this.track);
      const tiles = [];
      for (let c = 0; c < cols; c++) {
        const tile = createTile(kind, { caption: captionH > 0, size });
        setTransform(tile.el, 'translateX(' + c * this.stepX + 'px)');
        rowEl.appendChild(tile.el);
        tiles.push(tile);
      }
      this.rows.push({ el: rowEl, tiles, row: -1 });
    }
    this.render();
  }

  get rowCount() {
    return Math.ceil(this.total / this.cols);
  }

  setTotal(total) {
    this.total = total;
    this.refresh();
  }

  current() {
    return this.getItem(this.index);
  }

  currentEl() {
    const r = Math.floor(this.index / this.cols);
    const slot = this.rows[r % this.poolRows];
    const tile = slot && slot.row === r ? slot.tiles[this.index % this.cols] : null;
    return tile ? tile.frame : null;
  }

  // Data for some rows arrived: re-fill whatever is on screen.
  refresh() {
    for (const r of this.rows) r.row = -1;
    this.render();
  }

  move(dx, dy) {
    const col = this.index % this.cols;
    let next = this.index;
    if (dx) {
      if (col + dx < 0 || col + dx >= this.cols) return false;
      next += dx;
    }
    // ▲▼ held a while: three rows at a time, stopping at the first or last row.
    if (dy) {
      const k = holdJump(3);
      next += dy * this.cols * k;
      if (k > 1 && next < 0) next = col;
      if (k > 1 && next >= this.total) next = Math.min(this.total - 1, (this.rowCount - 1) * this.cols + col);
    }
    if (next < 0) return false;
    if (next >= this.total) {
      // Moving down into a short last row lands on its last item.
      if (dy > 0 && Math.floor(next / this.cols) < this.rowCount) next = this.total - 1;
      else return false;
    }
    if (next === this.index) return false;
    this.focusIndex(next);
    return true;
  }

  focusIndex(i) {
    this.index = Math.max(0, Math.min(this.total - 1, i));
    this.render();
    if (this.active) setActiveItem(this.current());
    if (this.onFocus) this.onFocus(this.current(), this.index);
  }

  setActive(on) {
    if (this.active === on) return;
    this.active = on;
    if (on) setActiveItem(this.current());
    this.render();
  }

  select() {
    const item = this.current();
    if (item && this.onSelect) this.onSelect(item, this.index);
  }

  render() {
    const focusRow = Math.floor(this.index / this.cols);
    // Keep the focused row second from the top (first row at the very top).
    this.scrollRow = this.noScroll ? 0 : Math.max(0, focusRow - 1);
    const firstRow = Math.max(0, this.scrollRow - 1);
    const lastRow = Math.min(this.rowCount, firstRow + this.poolRows);

    const col = this.index % this.cols;
    for (let r = firstRow; r < lastRow; r++) {
      const slot = this.rows[r % this.poolRows];
      if (slot.row !== r) {
        slot.row = r;
        setTransform(slot.el, 'translateY(' + r * this.stepY + 'px)');
        for (let c = 0; c < this.cols; c++) {
          const i = r * this.cols + c;
          const tile = slot.tiles[c];
          if (i < this.total) {
            tile.el.style.visibility = '';
            fillTile(tile, this.getItem(i) || null);
          } else {
            tile.el.style.visibility = 'hidden';
          }
        }
      }
      // Hide the row scrolled off the top so it doesn't poke into the top PAD
      // strip (over the focus-info line), without a full-grid mask or overlay.
      // It stays filled in the pool so scrolling back up is instant.
      const vis = r < this.scrollRow ? 'hidden' : '';
      if (slot.el.style.visibility !== vis) slot.el.style.visibility = vis;
      // Focus styles (focusfx.js): the focused tile and those near it (after fillTile so marquee measures real text).
      for (let c = 0; c < this.cols; c++) {
        const d = Math.abs(r - focusRow) + Math.abs(c - col);
        magnify(slot.tiles[c], this.active && d <= this.spread ? d : -1);
      }
    }
    for (const slot of this.rows) {
      if (slot.row < firstRow || slot.row >= lastRow) {
        slot.row = -1;
        slot.el.style.visibility = 'hidden';
      }
    }
    if (this.onNeed) this.onNeed(firstRow * this.cols, lastRow * this.cols + this.cols * 4);

    setTransform(this.track, 'translateY(' + (-this.scrollRow * this.stepY) + 'px)');
    // Scrolled, the row above would show in the top margin; hide that strip.
    toggleClass(this.el, 'scrolled', this.scrollRow > 0);
    setTransform(this.ringPos, 'translate(' + (col * this.stepX - 8) + 'px,' + (focusRow * this.stepY - 8) + 'px)');
    // No ring on nothing: before the first page answers, and when it's empty
    // (a library's Collections tab with none flashed one).
    const ring = this.total ? '' : 'hidden';
    if (this.ringPos.style.visibility !== ring) this.ringPos.style.visibility = ring;
  }
}
