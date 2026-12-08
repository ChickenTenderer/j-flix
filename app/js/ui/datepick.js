// Pick a day: Year · Month · Day in three columns. ◀▶ choose the column, ▲▼
// change it (▼ earlier), never past today; OK saves, Back leaves it. In a
// menu box, as ui/rating.js.
import { h, setText, toggleClass } from '../util/dom.js';
import * as router from '../router.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const daysIn = (y, m) => new Date(y, m + 1, 0).getDate();
const OLDEST = 1950;
// A film can be seen a little before its year (festivals, early screenings).
export const earliestFor = year => (year ? year - 2 : OLDEST);

// value: the day to start on (a Date; today when none). oldest: the earliest
// year (earliestFor(film year)). onSave(date): the day picked, at value's time
// of day (now when it's today).
export function showDatePick({ title, subtitle = '', value, oldest = OLDEST, onSave }) {
  const now = new Date();
  const start = value ? new Date(value) : now;
  const today = startOfDay(now);
  let y = start.getFullYear(), m = start.getMonth(), d = start.getDate();
  let col = 2; // 0 year, 1 month, 2 day
  const el = h('div', 'menu-overlay', document.body);
  const box = h('div', 'menu-box rate-box', el);
  h('div', 'menu-title', box).textContent = title || 'When';
  if (subtitle) h('div', 'menu-sub', box).textContent = subtitle;
  const cols = h('div', 'date-cols', box);
  const cells = ['Year', 'Month', 'Day'].map(name => {
    const c = h('div', 'date-col', cols);
    h('div', 'date-up', c).textContent = '▲';
    const v = h('div', 'date-val', c);
    h('div', 'date-down', c).textContent = '▼';
    h('div', 'date-name', c).textContent = name;
    return { c, v };
  });
  const label = h('div', 'rate-label', box);
  h('div', 'rate-hint', box).textContent = '◀ ▶  column    ▲ ▼  change    OK  save';

  // Never past today, and the day within its month.
  function clamp() {
    if (y < oldest) { y = oldest; m = 0; d = 1; }
    y = Math.min(today.getFullYear(), y);
    if (y === today.getFullYear()) m = Math.min(m, today.getMonth());
    d = Math.min(d, daysIn(y, m));
    if (y === today.getFullYear() && m === today.getMonth()) d = Math.min(d, today.getDate());
  }

  function render() {
    clamp();
    setText(cells[0].v, String(y));
    setText(cells[1].v, MONTHS[m]);
    setText(cells[2].v, String(d));
    cells.forEach((c, i) => toggleClass(c.c, 'focus', i === col));
    const day = new Date(y, m, d);
    const ago = Math.round((today - day) / 86400000);
    setText(label, DAYS[day.getDay()] + (ago === 0 ? ', today' : ago === 1 ? ', yesterday' : ago < 60 ? ', ' + ago + ' days ago' : ''));
  }
  render();

  function step(dir) {
    if (col === 0) y += dir;
    else if (col === 1) { m += dir; if (m < 0) { m = 11; y--; } else if (m > 11) { m = 0; y++; } }
    else {
      const next = new Date(y, m, d + dir);
      y = next.getFullYear(); m = next.getMonth(); d = next.getDate();
    }
    if (new Date(y, m, d) > today) { y = today.getFullYear(); m = today.getMonth(); d = today.getDate(); }
    if (y < oldest) { y = oldest; m = 0; d = 1; }
  }

  function close() {
    router.setModal(null);
    if (el.parentNode) el.parentNode.removeChild(el);
  }

  router.setModal({
    onKey(action) {
      if (action === 'left' || action === 'right') { col = Math.max(0, Math.min(2, col + (action === 'left' ? -1 : 1))); render(); return; }
      if (action === 'up' || action === 'down') { step(action === 'up' ? 1 : -1); render(); return; }
      if (action === 'back' || action === 'menu') { close(); return; }
      if (action === 'enter') {
        close();
        // Today: now. Another day: at the time of day it started with.
        const at = +new Date(y, m, d) === +today ? now
          : new Date(y, m, d, start.getHours(), start.getMinutes(), start.getSeconds());
        if (onSave) onSave(at);
      }
    },
  });
}
