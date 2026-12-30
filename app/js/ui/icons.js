// Inline SVG icons (stroke/fill use currentColor), drawn as thin outlines in the
// style of Plex's own icons; play/pause stay solid, as in Plex's player.
export const play = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7.5 4.8v14.4a.9.9 0 0 0 1.37.77l11.6-7.2a.9.9 0 0 0 0-1.54L8.87 4.03A.9.9 0 0 0 7.5 4.8z"/></svg>';
export const pause = '<svg viewBox="0 0 24 24"><rect fill="currentColor" x="6" y="4.5" width="4.2" height="15" rx="1"/><rect fill="currentColor" x="13.8" y="4.5" width="4.2" height="15" rx="1"/></svg>';
// Resume: a ring that fills with how far in you are, around a play triangle.
export function resume(p) {
  const r = 9.5;
  const c = 2 * Math.PI * r;
  const ring = '<circle cx="12" cy="12" r="' + r + '" fill="none" stroke="currentColor" stroke-width="1.8"';
  return '<svg viewBox="0 0 24 24">' + ring + ' stroke-opacity="0.3"/>' + ring + ' stroke-linecap="round" stroke-dasharray="' +
    (c * Math.max(0.04, Math.min(1, p))).toFixed(2) + ' ' + c.toFixed(2) + '" transform="rotate(-90 12 12)"/>' +
    '<path fill="currentColor" d="M10 8.2v7.6a.5.5 0 0 0 .76.43l6-3.8a.5.5 0 0 0 0-.86l-6-3.8a.5.5 0 0 0-.76.43z"/></svg>';
}
export const dots = '<svg viewBox="0 0 24 24"><g fill="currentColor"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></g></svg>';
export const stop = '<svg viewBox="0 0 24 24"><rect fill="currentColor" x="5.5" y="5.5" width="13" height="13" rx="1.6"/></svg>';
export const chapters = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="6" width="5.4" height="12" rx="1.2"/><rect x="9.3" y="6" width="5.4" height="12" rx="1.2"/><rect x="15.8" y="6" width="5.4" height="12" rx="1.2"/></g></svg>';
export const genres = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></g></svg>';
export const restart = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 3.8v4.6h4.6"/></g></svg>';
export const check = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.3 4.3L19 7.2"/></g></svg>';
export const uncheck = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/></g></svg>';
export const tv = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="4" width="18.4" height="12.6" rx="1.6"/><path d="M12 16.6v3.6M8.2 20.2h7.6"/></g></svg>';
export const search = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.7"/><path d="M15.4 15.4l5.3 5.3"/></g></svg>';
export const gear = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></g></svg>';
export const subtitles = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="5" width="18.4" height="14" rx="1.6"/><path d="M10.8 9.8a2.8 2.8 0 1 0 0 4.4M17.8 9.8a2.8 2.8 0 1 0 0 4.4"/></g></svg>';
export const audio = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.2L12 5.2v13.6l-4.8-4.3H4z"/><path d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8"/></g></svg>';

// A ring chart: Insights (what's been watched, and the Diary of it).
export const insights = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M15 3.9A8.5 8.5 0 0 1 20.1 9H15z"/></g></svg>';
export const star = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 16.9 6.4 20l1.3-6.2L3 9.5l6.3-.7z"/></svg>';
export const shuffle = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h3.2c4.6 0 6.4 10 11 10H21M3 17h3.2c1.7 0 2.9-1.4 4-3.3M13.8 10.3C14.9 8.4 16.1 7 17.8 7H21M18.2 4.2L21 7l-2.8 2.8M18.2 14.2L21 17l-2.8 2.8"/></g></svg>';
export const sort = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16M3.8 16.8L7 20l3.2-3.2M17 20V4M13.8 7.2L17 4l3.2 3.2"/></g></svg>';
export const arrowDown = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16M8.8 16.8L12 20l3.2-3.2"/></g></svg>';
export const arrowUp = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4M8.8 7.2L12 4l3.2 3.2"/></g></svg>';
export const collection = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="7.5" width="13.7" height="13.7" rx="1.6"/><path d="M6.8 3.8h11.8a1.6 1.6 0 0 1 1.6 1.6v11.8"/></g></svg>';
export const film = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="3.3" width="18.4" height="17.4" rx="1.6"/><path d="M7.3 3.3v17.4M16.7 3.3v17.4M2.8 7.7h4.5M2.8 12h4.5M2.8 16.3h4.5M16.7 7.7h4.5M16.7 12h4.5M16.7 16.3h4.5"/></g></svg>';
export const info = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.1" stroke-width="2.2"/></g></svg>';
export const home = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z"/></svg>';
export const close = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></g></svg>';
export const bookmark = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.3h12v17.4l-6-4.6-6 4.6z"/></g></svg>';
export const bookmarkFilled = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 3.3h12v17.4l-6-4.6-6 4.6z"/></svg>';
export const eye = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></g></svg>';
export const compass = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.7"/><path d="M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z"/></g></svg>';
export const eyeOff = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20L20 4"/></g></svg>';
// Grid view (library toolbar): a 3×3 of small tiles, unlike Genres' 2×2.
export const gridView = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><rect x="3.5" y="3.5" width="4.4" height="4.4" rx="1"/><rect x="9.8" y="3.5" width="4.4" height="4.4" rx="1"/><rect x="16.1" y="3.5" width="4.4" height="4.4" rx="1"/><rect x="3.5" y="9.8" width="4.4" height="4.4" rx="1"/><rect x="9.8" y="9.8" width="4.4" height="4.4" rx="1"/><rect x="16.1" y="9.8" width="4.4" height="4.4" rx="1"/><rect x="3.5" y="16.1" width="4.4" height="4.4" rx="1"/><rect x="9.8" y="16.1" width="4.4" height="4.4" rx="1"/><rect x="16.1" y="16.1" width="4.4" height="4.4" rx="1"/></g></svg>';
export const list = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="4" height="5" rx="1"/><rect x="3" y="14.5" width="4" height="5" rx="1"/><path d="M10.5 6h10M10.5 8.5h6M10.5 16h10M10.5 18.5h6"/></g></svg>';
export const filter = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5h17l-6.5 8v6.2l-4-2.1V13z"/></g></svg>';

// Jump back / forward: an arrow looping round to the number of seconds.
// dir -1 points left with the number bottom left; +1 is its mirror image.
export function skip(dir, seconds) {
  const loop = '<path d="M13 2L7 8l6 6M7 8h21a6 6 0 0 1 6 6v9a6 6 0 0 1-6 6h-4"' + (dir > 0 ? ' transform="translate(40 0) scale(-1 1)"' : '') + '/>';
  return '<svg class="skip-icon" viewBox="0 0 40 34"><g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">' + loop + '</g>'
    + '<text x="' + (dir > 0 ? 39 : 1) + '" y="33" text-anchor="' + (dir > 0 ? 'end' : 'start') + '" font-size="14" font-weight="700" fill="currentColor">' + seconds + '</text></svg>';
}
export const arrowRight = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12h15M13.5 6l6 6-6 6"/></g></svg>';
export const lock = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="10" rx="1.8"/><path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/></g></svg>';
// TMDB-style person placeholders (male & female silhouettes on muted slate).
export const personMale = '<svg viewBox="0 0 200 200"><rect width="200" height="200" fill="#1f3044"/><path fill="#3c526b" d="M100 36c-20 0-34 15-34 36 0 14 6 28 14 35 6 5 13 8 20 8s14-3 20-8c8-7 14-21 14-35 0-21-14-36-34-36zm-27 80c-19 8-35 19-39 27-2 4-2 10-2 15v8c0 5 4 9 9 9h118c5 0 9-4 9-9v-8c0-5 0-11-2-15-4-8-20-19-39-27-8 7-17 11-27 11s-19-4-27-11z"/></svg>';
export const personFemale = '<svg viewBox="0 0 200 200"><rect width="200" height="200" fill="#1f3044"/><path fill="#3c526b" d="M100 32c-25 0-42 18-42 44 0 18-4 32-10 42 5 3 12 4 19 3 4 2 8 3 12 3-17 8-32 18-36 26-2 4-2 10-2 14v8c0 5 4 9 9 9h100c5 0 9-4 9-9v-8c0-4 0-10-2-14-4-8-19-18-36-26 4 0 8-1 12-3 7 1 14 0 19-3-6-10-10-24-10-42 0-26-17-44-42-44z"/></svg>';
export const personPlaceholder = p => (p && (p.gender === 1 || p.gender === 'female' || /actress/i.test(p.sub || '')) ? personFemale : personMale);
// An Oscar: the gold figure (its right side shaded) on a dark base with a gold plaque.
export const statuette = '<svg viewBox="6.1 0.8 11.8 22.0"><defs><clipPath id="jflix-oscar-shade"><rect x="12" y="0" width="12" height="16"/></clipPath></defs><g transform="translate(12 0) scale(1.25 1) translate(-12 0)"><g fill="#f6b52a"><rect x="10.85" y="1" width="2.3" height="2.6" rx="1"/><path d="M10.1 4h3.8c.7 0 1.2.5 1.1 1.2l-.35 2.7c-.05.4-.25.7-.6.9l-.5.3-.55 5.3h-2l-.55-5.3-.5-.3c-.35-.2-.55-.5-.6-.9L9 5.2C8.9 4.5 9.4 4 10.1 4z"/><rect x="9.9" y="14.4" width="4.2" height="1.1" rx=".45"/></g><g fill="#dd9513" clip-path="url(#jflix-oscar-shade)"><rect x="10.85" y="1" width="2.3" height="2.6" rx="1"/><path d="M10.1 4h3.8c.7 0 1.2.5 1.1 1.2l-.35 2.7c-.05.4-.25.7-.6.9l-.5.3-.55 5.3h-2l-.55-5.3-.5-.3c-.35-.2-.55-.5-.6-.9L9 5.2C8.9 4.5 9.4 4 10.1 4z"/><rect x="9.9" y="14.4" width="4.2" height="1.1" rx=".45"/></g></g><rect x="6.4" y="15.8" width="11.2" height="6.8" rx="1.4" fill="#2c3240" stroke="#566078" stroke-width=".35"/><rect x="6.6" y="16" width="10.8" height="1.3" rx=".6" fill="#465066"/><rect x="9.6" y="18.4" width="4.8" height="2" rx=".35" fill="#f6b52a"/></svg>';
// An Emmy: the gold winged figure holding an atom, on a matching dark base.
export const emmy = '<svg viewBox="4.2 0.8 15.6 22.0"><g fill="#f6b52a"><circle cx="12" cy="3.6" r="2.1" fill="none" stroke="#f6b52a" stroke-width=".95"/><ellipse cx="12" cy="3.6" rx="2.3" ry=".9" transform="rotate(35 12 3.6)" fill="none" stroke="#f6b52a" stroke-width=".7"/><ellipse cx="12" cy="3.6" rx="2.3" ry=".9" transform="rotate(-35 12 3.6)" fill="none" stroke="#f6b52a" stroke-width=".7"/><circle cx="12" cy="3.6" r=".65"/><path d="M9.6 7.4L5.0 4.6c-.4 1.8.4 3.5 2.1 4.6l2.3 1.2z" fill="#dd9513"/><path d="M14.4 7.4L19.0 4.6c.4 1.8-.4 3.5-2.1 4.6l-2.3 1.2z"/><circle cx="12" cy="7.2" r="1.15"/><path d="M10.4 8.6h3.2l-.7 5.8h-1.8z"/><rect x="9.6" y="14.4" width="4.8" height="1.1" rx=".45"/></g><rect x="6.4" y="15.8" width="11.2" height="6.8" rx="1.4" fill="#2c3240" stroke="#566078" stroke-width=".35"/><rect x="6.6" y="16" width="10.8" height="1.3" rx=".6" fill="#465066"/><rect x="9.6" y="18.4" width="4.8" height="2" rx=".35" fill="#f6b52a"/></svg>';
// Monochrome (currentColor) Oscar and Emmy for sort pills and menus.
export const statuetteMono = '<svg viewBox="6.1 0.8 11.8 22.0"><g fill="currentColor"><g transform="translate(12 0) scale(1.25 1) translate(-12 0)"><rect x="10.85" y="1" width="2.3" height="2.6" rx="1"/><path d="M10.1 4h3.8c.7 0 1.2.5 1.1 1.2l-.35 2.7c-.05.4-.25.7-.6.9l-.5.3-.55 5.3h-2l-.55-5.3-.5-.3c-.35-.2-.55-.5-.6-.9L9 5.2C8.9 4.5 9.4 4 10.1 4z"/><rect x="9.9" y="14.4" width="4.2" height="1.1" rx=".45"/></g><rect x="6.4" y="15.8" width="11.2" height="6.8" rx="1.4"/></g></svg>';
export const emmyMono = '<svg viewBox="4.2 0.8 15.6 22.0"><g fill="currentColor"><circle cx="12" cy="3.6" r="2.1" fill="none" stroke="currentColor" stroke-width=".95"/><ellipse cx="12" cy="3.6" rx="2.3" ry=".9" transform="rotate(35 12 3.6)" fill="none" stroke="currentColor" stroke-width=".7"/><ellipse cx="12" cy="3.6" rx="2.3" ry=".9" transform="rotate(-35 12 3.6)" fill="none" stroke="currentColor" stroke-width=".7"/><circle cx="12" cy="3.6" r=".65"/><path d="M9.6 7.4L5.0 4.6c-.4 1.8.4 3.5 2.1 4.6l2.3 1.2z"/><path d="M14.4 7.4L19.0 4.6c.4 1.8-.4 3.5-2.1 4.6l-2.3 1.2z"/><circle cx="12" cy="7.2" r="1.15"/><path d="M10.4 8.6h3.2l-.7 5.8h-1.8z"/><rect x="9.6" y="14.4" width="4.8" height="1.1" rx=".45"/><rect x="6.4" y="15.8" width="11.2" height="6.8" rx="1.4"/></g></svg>';
// Settings' categories and sections (screens/settings.js), large on the left.
const line = d => '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + d + '</g></svg>';
export const playRect = line('<rect x="2.8" y="4.5" width="18.4" height="15" rx="2"/><path d="M10 9.2v5.6l4.6-2.8z"/>');
export const person = line('<circle cx="12" cy="12" r="9.2"/><circle cx="12" cy="10" r="3.2"/><path d="M6.3 18.4c1.3-2.2 3.3-3.3 5.7-3.3s4.4 1.1 5.7 3.3"/>');
export const palette = line('<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.1"/><circle cx="10" cy="7.3" r="1.1"/><circle cx="14.6" cy="7.3" r="1.1"/><circle cx="17.3" cy="10.6" r="1.1"/>');
export const sparkles = line('<path d="M10 3.5l1.6 4.6 4.6 1.6-4.6 1.6L10 15.9l-1.6-4.6-4.6-1.6 4.6-1.6z"/><path d="M17.5 13.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>');
export const saverTv = line('<rect x="2.8" y="4" width="18.4" height="12.6" rx="1.6"/><path d="M12 16.6v3.6M8.2 20.2h7.6"/><path d="M12 6.8l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z"/>');
export const books = line('<rect x="3.5" y="4" width="4" height="16" rx=".8"/><rect x="8.8" y="6" width="4" height="14" rx=".8"/><path d="M14.6 7.4l3.8-1 3.1 13.3-3.8 1z"/>');
export const page = line('<path d="M6 3h8.5L19 7.5V21H6z"/><path d="M14.5 3v4.5H19M9 11h7M9 14.5h7M9 18h4.5"/>');
export const textSize = line('<path d="M3.5 18.5L8 6.5l4.5 12M5.2 14.5h5.6"/><path d="M14 18.5l3.2-8 3.3 8M15.1 15.7h4.3"/>');
export const scope = line('<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>');
export const book = line('<path d="M4 4.5h6a2 2 0 0 1 2 2V20a1.6 1.6 0 0 0-1.6-1.6H4zM20 4.5h-6a2 2 0 0 0-2 2V20a1.6 1.6 0 0 1 1.6-1.6H20z"/>');
export const people = line('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.8-3 2.8-4.6 5.5-4.6s4.7 1.6 5.5 4.6"/><circle cx="16.5" cy="9" r="2.4"/><path d="M15.4 14.5c2.4-.2 4.2 1.2 5 4"/>');
export const hand = line('<path d="M9 11.5V5a1.5 1.5 0 0 1 3 0v6M12 10V8.5a1.5 1.5 0 0 1 3 0V11M15 10.5a1.5 1.5 0 0 1 3 0v4c0 3.6-2.4 6-5.8 6-2.3 0-3.7-.9-5-2.8L4.6 14a1.5 1.5 0 0 1 2.4-1.8L9 14.5"/>');
// The TV's home bar: a TV with a row of tiles along the bottom of its screen.
export const homeBar = line('<rect x="2.8" y="4" width="18.4" height="12.6" rx="1.6"/><path d="M12 16.6v3.6M8.2 20.2h7.6"/><rect x="5.4" y="10.6" width="3.6" height="3.4" rx=".6"/><rect x="10.2" y="10.6" width="3.6" height="3.4" rx=".6"/><rect x="15" y="10.6" width="3.6" height="3.4" rx=".6"/>');
export const menubar = line('<rect x="2.8" y="4" width="18.4" height="16" rx="2"/><path d="M2.8 8.5h18.4M6 6.3h3M11 6.3h3"/>');
export const rowsIcon = line('<rect x="3" y="4.5" width="18" height="6.5" rx="1.4"/><rect x="3" y="13" width="18" height="6.5" rx="1.4"/>');
export const stack = line('<rect x="4.5" y="7.5" width="15" height="12" rx="1.6"/><path d="M6.5 5h11M8.5 2.8h7"/>');
export const forward = line('<path d="M3.5 6.5l7.5 5.5-7.5 5.5zM12 6.5l7.5 5.5-7.5 5.5z"/>');
export const marks = line('<path d="M4 6.5h9M4 11.5h9M4 16.5h6"/><path d="M14.5 15.5l2.2 2.2 4-4.4"/>');
export const upNext = line('<rect x="3" y="7" width="13.5" height="11" rx="1.6"/><path d="M19 9.5v9.5a1.5 1.5 0 0 1-1.5 1.5H6"/><path d="M8.5 10v5l4-2.5z"/>');
export const pauseRect = line('<rect x="2.8" y="4.5" width="18.4" height="15" rx="2"/><path d="M10 9v6M14 9v6"/>');
export const picture = line('<rect x="3" y="4.5" width="18" height="15" rx="1.8"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M3.5 17.5l5-4.5 3.5 3 3-2.5 5.5 4.5"/>');
export const grid3 = line('<rect x="3.5" y="3.5" width="4.6" height="4.6" rx=".8"/><rect x="9.7" y="3.5" width="4.6" height="4.6" rx=".8"/><rect x="15.9" y="3.5" width="4.6" height="4.6" rx=".8"/><rect x="3.5" y="9.7" width="4.6" height="4.6" rx=".8"/><rect x="9.7" y="9.7" width="4.6" height="4.6" rx=".8"/><rect x="15.9" y="9.7" width="4.6" height="4.6" rx=".8"/><rect x="3.5" y="15.9" width="4.6" height="4.6" rx=".8"/><rect x="9.7" y="15.9" width="4.6" height="4.6" rx=".8"/><rect x="15.9" y="15.9" width="4.6" height="4.6" rx=".8"/>');
export const code = line('<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5"/>');
export const chevronRight = line('<path d="M9 5.5l6.5 6.5L9 18.5"/>');
export const chevronLeft = line('<path d="M15 5.5L8.5 12l6.5 6.5"/>');
// Requests (ui/request.js): ask for it, on its way, waiting, didn't work.
export const plusCircle = line('<circle cx="12" cy="12" r="8.6"/><path d="M12 8v8M8 12h8"/>');
export const download = line('<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5v8M8.5 12.5l3.5 3.5 3.5-3.5"/>');
export const calendar = line('<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 9.8h17M8 3v4M16 3v4"/>');
export const clockIcon = line('<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5V12l3 2"/>');
export const trophy = line('<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H5a2 2 0 0 0 0 4h3M16 6h3a2 2 0 0 1 0 4h-3M12 13v4M9 20h6M10 17h4"/>');
export const alert = line('<circle cx="12" cy="12" r="8.6"/><path d="M12 7.5v5.5M12 16.2v.3"/>');
// The song playing, in the queue: bars that move (app.css, .playing-bars).
export const playingBars = '<svg class="playing-bars" viewBox="0 0 24 24"><g fill="currentColor"><rect x="4" y="4" width="4" height="16" rx="1.5"/><rect x="10" y="4" width="4" height="16" rx="1.5"/><rect x="16" y="4" width="4" height="16" rx="1.5"/></g></svg>';
export const columns = line('<path d="M3.5 20.5h17"/><path d="M6.5 17v-5M12 17V5M17.5 17V9"/>');
export const music = line('<path d="M9 17.5V6.5l10-2v11"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>');
export const radio = line('<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13"/>');
export const fire = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"/></svg>';

// Explore "Browse By Award" icons, all in the same line() style with distinct
// trophy/emblem silhouettes for each festival or award.
const AWARDS = [
  // Academy Awards (Oscar statuette on tiered pedestal)
  [/academy|oscar/i, line('<circle cx="12" cy="4.4" r="1.8"/><path d="M9.2 7.5h5.6l-.8 3.6-.8 6.4h-2.4l-.8-6.4zM9.6 10.2h4.8M8.5 17.5h7v1.8h-7zM7 19.3h10v1.7H7z"/>')],
  // BAFTA (theatrical mask)
  [/bafta/i, line('<path d="M5.5 4.5h13v7.5c0 4.5-3 7.8-6.5 8.8-3.5-1-6.5-4.3-6.5-8.8V4.5z"/><path d="M8.2 9.8h2.6M13.2 9.8h2.6M12 9.8v3.6M9.4 15.6c1.5 1 3.7 1 5.2 0"/>')],
  // Berlin (Golden Bear)
  [/berlin/i, line('<circle cx="9.2" cy="4.6" r="1.1"/><circle cx="14.8" cy="4.6" r="1.1"/><path d="M9 6.2c1.8-.9 4.2-.9 6 0l1.4 2.4c.7 1.3.4 3-.5 4.1l.6 4.8h-2.6l-.6-2.5h-2.6l-.6 2.5H7.5l.6-4.8c-.9-1.1-1.2-2.8-.5-4.1zM6.5 20h11"/>')],
  // Cannes (Palme d'Or palm frond)
  [/cannes/i, line('<path d="M12 20.5c0-6 .5-11.5 2.5-16.5"/><path d="M12.3 16.5c-2.8-.4-5-1.8-6.3-3.5M12.6 13c-2.8-.5-4.8-1.7-5.8-3.4M13.1 9.6c-2.3-.5-4-1.6-4.8-3M12.3 16.5c2.6-.6 4.6-2 5.7-3.8M12.6 13c2.5-.6 4.3-1.9 5.2-3.6M13.1 9.6c2-.6 3.5-1.7 4.2-3.1"/>')],
  // Emmys (winged statuette holding atom)
  [/emmy/i, line('<circle cx="12" cy="4.8" r="2.2"/><path d="M9.8 4.8h4.4M12 7v2.2M12 9.2L7 6.5c.6 2.6 2 4.3 4 5M12 9.2l5-2.7c-.6 2.6-2 4.3-4 5M10.8 11.5L10 17.5h4l-.8-6M8 17.5h8v2.5H8z"/>')],
  // Golden Globes (globe wrapped in filmstrip on pedestal)
  [/golden\s*globe/i, line('<circle cx="12" cy="8.5" r="4.8"/><path d="M6.4 10.2c3.5 1.2 7.7 1.2 11.2-1.8M7.8 6.8c2.8.8 5.8.6 8.4-.8M12 13.3v4.2M8.5 17.5h7v2.5h-7z"/>')],
  // Independent Spirit (bird perched on pillar)
  [/spirit/i, line('<path d="M8.5 8.5c1.5-2.5 4.2-3.5 6.8-2.5l1.7-.8-.8 2c-.6 1.5-2 2.5-3.8 2.8l-3.4.3-2 1.2z"/><path d="M10.2 10.5h3.6v7.5h-3.6zM8 18h8v2.5H8z"/>')],
  // SXSW (South by Southwest arrow star)
  [/sxsw/i, line('<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/><path d="M12 8.5v7M8.5 12h7"/>')],
  // Saturn (ringed planet)
  [/saturn/i, line('<circle cx="12" cy="12" r="4.8"/><ellipse cx="12" cy="12" rx="9.5" ry="3.4" transform="rotate(-24 12 12)"/>')],
  // Sundance (rising sun over peak)
  [/sundance/i, line('<path d="M4 17.5l5-5.5 3.5 3.5 2.5-2.5 5 4.5H4z"/><path d="M8.2 12a3.8 3.8 0 0 1 7.6 0M12 4.2v2.2M6.2 6.6l1.5 1.5M17.8 6.6l-1.5 1.5M4.2 11.5h2M17.8 11.5h2"/>')],
  // Toronto (TIFF maple leaf)
  [/toronto|tiff/i, line('<path d="M12 3l1.6 4.2 3.2-1.4-1 3.4 3.7 1.2-2.8 2.3.8 2.5-4.3-.6V20h-2.4v-5.4l-4.3.6.8-2.5-2.8-2.3 3.7-1.2-1-3.4 3.2 1.4z"/>')],
  // Venice (Winged Lion emblem)
  [/venice/i, line('<path d="M5 17.5h14v2H5zM7.5 17.5V13c0-2.5 1.8-4.5 4.5-4.5h3.5l2 2.2-1.5 1.8v5M9.5 10.5L5.5 6.5c2.2-.2 4.4.6 6 2M15.5 8.5c1-.8 2-1.8 2.2-3.2-1.4.4-2.6 1.2-3.4 2.2"/>')],
];

export function awardIcon(title) {
  if (!title) return '';
  const hit = AWARDS.find(([re]) => re.test(title));
  return hit ? hit[1] : '';
}
