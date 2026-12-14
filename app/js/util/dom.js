export function h(tag, className, parent) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (parent) parent.appendChild(el);
  return el;
}

// Skip DOM writes when nothing changed; text and style writes are what
// invalidate paint on recycled nodes.
export function setText(el, value) {
  value = value == null ? '' : String(value);
  if (el._text !== value) {
    el._text = value;
    el.textContent = value;
  }
}

export function setTransform(el, value) {
  if (el._tf !== value) {
    el._tf = value;
    el.style.transform = value;
  }
}

// Shrink a one-line (nowrap) title until it fits its box, between max and
// min px. One measurement: text width scales with font size.
export function fitText(el, max, min) {
  el.style.fontSize = max + 'px';
  const room = el.clientWidth;
  const need = el.scrollWidth;
  if (!room || need <= room) return;
  el.style.fontSize = Math.max(min, Math.floor(max * room / need)) + 'px';
}

// Is a one-line text cut off (drawn with its "…")? Measured exactly: a
// title 0.4 px too wide rounds to a scrollWidth that seems to fit.
export function overflows(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.25;
}

// Where a long title splits into its main part and the rest: the first
// ": " or spaced dash (" - ", " – ", " — "), with words on both sides.
// [main, rest], or null when there's nowhere to split.
export function titleParts(t) {
  const s = String(t || '');
  const m = /(: | [-–—] )/.exec(s);
  if (!m || m.index < 3 || s.length - m.index - m[0].length < 5) return null;
  return [s.slice(0, m.index), s.slice(m.index + m[0].length)];
}

// The main part of a long title (for one-line places it doesn't fit); the
// whole title when it has no split.
export function mainTitle(t) {
  const p = titleParts(t);
  return p ? p[0] : String(t || '');
}

// A title page's title: shrunk to fit as fitText. One that still doesn't
// fit splits (titleParts), the rest on a smaller line under it
// (.title-rest); one with nowhere to split wraps onto a second line
// (.title-wrap), then ends in "…".
export function fitTitle(el, max, min) {
  const full = el._text != null ? el._text : el.textContent;
  if (el._split) { el.textContent = full; el._split = false; }
  el.classList.remove('title-wrap', 'title-clamp');
  fitText(el, max, min);
  if (!overflows(el)) return;
  const parts = titleParts(full);
  if (!parts) {
    // Two lines: as big as about twice the width allows (some slack for
    // where the line breaks), never under min.
    el.style.fontSize = max + 'px';
    const range = document.createRange();
    range.selectNodeContents(el);
    const need = range.getBoundingClientRect().width;
    const room = el.getBoundingClientRect().width;
    let size = Math.max(min, Math.min(max, Math.floor(max * 1.8 * room / need)));
    // Lines break at words: smaller until all of it fits in two (else "…" at
    // min). Measured unclamped, as the clamp hides what's past line two.
    el.style.whiteSpace = 'normal';
    const lines = () => el.getBoundingClientRect().height / (parseFloat(getComputedStyle(el).lineHeight) || size * 1.1);
    el.style.fontSize = size + 'px';
    while (size > min && lines() > 2.2) {
      size = Math.max(min, size - 3);
      el.style.fontSize = size + 'px';
    }
    el.style.whiteSpace = '';
    el.classList.add('title-wrap');
    // Too long for two lines even at min: cut after the second, with "…".
    if (lines() > 2.2) el.classList.add('title-clamp');
    return;
  }
  el.textContent = parts[0];
  el._split = true;
  fitText(el, max, min);
  const rest = document.createElement('div');
  rest.className = 'title-rest';
  rest.textContent = parts[1];
  el.appendChild(rest);
}

export function show(el, visible) {
  const v = visible ? '' : 'none';
  if (el._disp !== v) {
    el._disp = v;
    el.style.display = v;
  }
}

export function toggleClass(el, name, on) {
  if (el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on);
}

// Consistent summary width across Home and detail/music/request pages:
// max 900px (+15% over Home's original 780px), narrowing down to 700px (-10%)
// for shorter summaries so text balances across 2–3 lines instead of 1–2 wide ones.
export function setSummary(el, value) {
  const text = value == null ? '' : String(value);
  setText(el, text);
  const len = text.length;
  const w = len <= 165 ? 700 : len >= 230 ? 900 : Math.round(700 + (len - 165) * 200 / 65);
  if (el._sw !== w) {
    el._sw = w;
    el.style.maxWidth = w + 'px';
  }
}
