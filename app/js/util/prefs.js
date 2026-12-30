// Playback preferences (Settings → Playback), saved on this TV.
import * as store from './store.js';

const DEFAULTS = {
  updateCheck: true,
  serverDot: true,       // a shared server's colour dot on its titles' posters (ui/tile.js)     // Settings → About: look on GitHub for a newer J-FLIX (ui/update.js)
  sharedLibsInBar: 'more', // other servers' libraries in the top bar: 'dropdown' (in Movies/TV menus and More) or 'more' (in More only)
  sharedOnHome: true,    // show other servers' media (Continue Watching, New from friends) on Home
  skipBack: 10,          // seconds, the control left of play/pause
  skipForward: 30,       // seconds, the control right of it
  introSkip: 'button',   // intro markers: 'button' (Skip Intro), 'auto' or 'off' (older setting: autoSkipIntro)
  credits: 'button',     // credits markers: 'button' (Skip Credits), 'auto' (skip by itself) or 'off' (ignore them; the server's credits detection is often off)
  recapSkip: 'button',   // "previously on" markers, same choices as introSkip
  adSkip: 'button',      // commercial markers (DVR recordings), same choices
  homeShuffle: 'unwatched', // home Shuffle button: 'unwatched', 'all', 'unwatchedShows', 'allShows' or 'anything'
  quality: 'auto',       // streaming quality, see util/quality.js
  screensaver: 5,        // minutes without a key press (may be fractional); 0 = off
  screensaverLogo: 'backdrops', // 'logo', 'dvd', 'backdrops', 'posters', 'photos', 'pipes', 'starfield', 'beziers' or 'scenes'
  screensaverScene: 'random', // scenes: 'random', 'aurora', 'nebula', 'plasma' (shown as Silk), 'fireflies', 'lava', 'waves', 'pool' or 'blackhole'
  nightSky: 'auto',        // Fireflies' stars: 'auto' (the time zone's), 'far', 'north', 'tropics' or 'south' (ui/nightsky.js)
  screensaverText: true,  // backdrops, posters and photos: title and clock over the pictures
  screensaverGradient: true, // backdrops, posters and photos: dark gradient along the bottom
  screensaverLayout: 'single', // posters and photos: 'single' (featured) or 'collage' (multi-image wall)
  screensaverPhotoLibrary: '', // photos: '' (all photo libraries) or a photo section key
  textSize: 'medium',    // overview text on Home and the detail pages: 'small', 'medium' or 'large'
  uiSounds: 'normal',    // UI sound volume: 'quiet', 'normal' or 'loud' (ui/sfx.js)
  uiSoundsMode: 'all',   // which UI sounds play: 'none', 'all' or 'confirm' (Enter / Back)
  themeMusic: true,      // a show's theme tune on its pages
  themeMusicVolume: 35,  // theme tune volume on show pages (5–100%)
  singleSeasonPoster: true, // TV shows with one season: show season poster (false = episodes directly)
  startupAnimation: true, // J-FLIX logo animation while the app starts
  homeLogo: true,        // J-FLIX logo at the top left of Home
  menuBar: 'top',        // where the main menu lives: 'top' (horizontal bar) or 'left' (a line on the left edge that opens into a menu)
  topBarOnHome: 'show',  // top menu bar on Home: 'show' (always visible) or 'hide' (tucked behind the top line until you press ▲)
  stillWatching: 3,      // hours of autoplay with no key press before asking "Still watching?"; 0 = never
  stillWatchingEpisodes: 3, // or after this many episodes autoplayed in a row with no key press; 0 = no limit
  libsInBar: 'fit',      // libraries in Home's top bar: 'fit' (as many as fit, rest in More), 'list' (all in Libraries) or 'scroll' (all in the bar)
  shelvesInBar: 'fit',   // pinned collections and playlists in Home's top bar: 'fit' (as many as fit, the rest in the Pinned list) or 'list' (all in the list)
  homeRefresh: 5,        // minutes between automatic refreshes of Home while it's showing; 0 = off
  hideWatched: 'off',    // watched titles left out: 'off', 'home' (Home's rows but Continue Watching) or 'all' (also libraries, Recommended, collections, a show's episodes)
  libraryOrder: [],      // Settings → Account → Libraries: section keys in order
  libraryHidden: null,   // null: movies & shows only; array: section keys hidden from J-FLIX
  tileCorners: 'rounded', // posters and thumbnails: 'rounded' or 'square'
  autoplay: 10,          // up-next countdown in seconds; 0 = don't play the next one by itself
  continueWatching: 'page', // OK on a Continue Watching tile: 'page' opens it, 'play' resumes
  badgeStyle: 'box',     // watched / unwatched-count badge: 'box' (Plex's corner box) or 'pill'
  previewTiles: 'wide',  // home-bar tiles: 'wide' (16:9 art) or 'poster' (2:3)
  previewRows: undefined, // home-bar rows: Home's row ids (platform/preview.js); unset: Continue Watching and recently added films and shows
  homeTrailers: 'off',   // Home and Recommended: 'on', 'muted' or 'off' (ui/trailer.js)
  homeTileSize: 'medium', // Home's poster and wide rows: 'small', 'medium' or 'large' (ui/tile.js homeTileSize)
  heroCarousel: true,    // Home: the hero rotates through featured items until you move into the rows
  carouselSource: ['movies', 'shows', 'theme'], // what it shows: ui/carousel.js CAROUSEL_SOURCES
  carouselMinScore: 6,   // ...only titles the audience rated this high (out of 10; 0 any)
  carouselReleased: '', // ...only titles released within: '', '-90d', '-180d', '-1y' or '-2y' (ui/carousel.js RELEASED)
  carouselAction: 'page', // OK on a featured carousel slide: 'page' opens its title page, 'play' plays it
  episodeAction: 'page', // OK on an episode tile (outside Continue Watching): 'page' opens it, 'play' plays
  startupSection: 'home', // 'home' or a library section key to open at launch
  libraryView: 'grid',   // libraries: 'grid' or 'list' (each library can override with its toolbar button)
  libraryDensity: 7,     // library grid columns
  gridSpacing: 'normal', // library grid gaps: 'tight', 'normal' or 'spacious'
  episodeArt: 'series',  // episodes in poster rows: 'series' poster, 'season' poster or 'thumb' (wide rows with the episode's own picture)
  showEpisodeNumber: true, // "S1 · E2" chip on episode tiles
  preferredLanguage: 'eng', // your Plex account's subtitle language (plex/tracklangs.js), for subtitles while rewinding and recap captions
  cinemaTrailers: 0,    // trailers before a movie played from the start (Plex's Cinema Trailers): 0–5
  cinemaPreroll: true, // play the server's pre-roll video before a movie played from the start
  rewindSubs: true,     // player: with subtitles off, a rewind shows them until it's back where it was
  allowDelete: false,   // the admin's item menu: Delete…, files and all (nav.js)
  smartRows: true,      // Home: J-FLIX's own rows (plex/smartrows.js)
  smartRowsHidden: [],  // J-FLIX row kinds hidden on Home: 'top', 'because', 'mood', 'series'
  airingRows: false,    // Home: Recently aired and Airing soon (plex/airing.js)
  airingAired: false,   // Home: Recently aired row (plex/airing.js)
  airingSoon: false,    // Home: Airing soon row (plex/airing.js)
  libraryTabMovies: 'recommended', // the tab a movie library opens on (ui/libtabs.js): 'recommended', 'library', 'collections' or 'genres'
  libraryTabShows: 'recommended',  // ...and a TV library
  originalTitle: 'original', // title pages: a title's name in its own language, when it differs: 'off', 'original' (as written), 'latin' (plex/latin.js) or 'both'
  showActivity: true,   // title pages: you and your friends who watched it or put it on their Watchlist (Plex's activity feed)
  showMissing: true,    // title pages: aired seasons and episodes the library hasn't, greyed in their places (from plex.tv)
  hideSpoilers: false,   // unwatched episodes: summaries hidden until revealed
  spoilerPictures: false, // with hideSpoilers: their pictures blurred too (by the server's photo transcoder)
  spoilerTitles: false,   // with spoilerPictures: their titles as "Episode 3" too
  showWatched: true,     // check badge on watched items
  showUnwatchedCount: true, // unwatched-episode count on shows and seasons
  uiSize: 90,            // interface size in percent (util/screen.js): 100 for across the room, down to 70 up close
  themeGradient: true,   // subtle lighter top-left glow when Background is Theme colour (ui/backdrop.js)
  focusStyle: 'pop',     // how focus shows on tiles: 'slide' (border), 'spotlight' or 'magnify' (ui/focusfx.js)
  rowFocus: 'middle',    // a row's focused tile: 'left' (fixed in the first place, the row slides, as Plex) or 'middle'
  focusAnimation: true,  // off: focus and rows jump instead of sliding or fading
  scrollTitles: true,    // a cut-off title (focused tile, menu title) scrolls round in a loop (ui/focusfx.js); off: it ends in "…"
  focusGlow: true,       // the soft glow around the focus border
  scrollSpeed: 'smooth', // vertical row scroll on Home & Recommended: 'fast' (280ms) or 'smooth' (450ms)
  transparencyEffects: !/Tizen [1-6]\./.test(navigator.userAgent), // soft edge fades on rows, the top bar and scrollable lists (off on Tizen 6: Velox's TV build has none)
  ratingLogos: 'colour', // rating source logos: 'colour' or 'mono' (one colour)
  ratingOrder: ['rt', 'imdb', 'tmdb', 'oscars'],
  ratingHidden: [],
  homeRatingLogos: 'colour', // rating source logos on Home: 'colour' or 'mono' (separate from title pages)
  homeRatingOrder: ['rt', 'imdb', 'tmdb', 'oscars'],
  homeRatingHidden: [],
  showOscars: true,
  reviews: 'critics',    // title pages' Ratings & Reviews row: 'both' (Plex users and Rotten Tomatoes critics), 'users', 'critics' or 'off'
  showAdvisory: true,    // Common Sense Media's age and one line on detail pages (from plex.tv)      // a film's Oscars next to its ratings (from plex.tv)
  clockOnDetails: true,  // the clock on detail and season pages too (off: Home only)
  parentalEnabled: false, // require a code before playing titles with a locked content rating
  parentalType: 'pin',    // 'pin' (numerical), 'buttons' (remote arrows) or 'password' (text)
  parentalCode: '',       // up to 8 values (digits, U/D/L/R, or characters)
  parentalRatings: ['MA 15+', 'R', 'R 18+', 'NC-17', 'TV-MA'], // content ratings that require the code
  musicWaveform: true,   // music player progress bar: loudness waveform coloured from album art (off: straight bar)
  musicArtAccent: 'all', // music player album art colour: 'all', 'text', 'waveform' or 'off' (use J-FLIX accent)
  musicTrackInfo: true,  // music player: show file type, bitrate (kbps) and year
  musicLrclib: false,    // music player: lyrics from lrclib.net when Plex has none (sends the song's name, artist, album and length there)
  musicBlend: false,     // music player: a song's end fades out as the next fades in
  musicBlendTime: 15,    // ...over at most this many seconds
  musicAutoLyrics: false, // music player: open the lyrics pane automatically when a song has lyrics
  pickUserAtStart: false, // Plex Home: "Who's watching?" when the app starts (off: the last user)
  buttonLabels: 'always', // title pages' buttons: 'always' icon and words, 'focused' (icons, words on the focused one) or 'never' (icons only)
  castShape: 'round',    // cast & crew photos: 'round' or 'rounded' (rounded square)
  requests: false,       // Settings → Library → Requests: Seerr requests at all (the address is kept when off)
  seerrUrl: '',         // Seerr (Overseerr / Jellyseerr), e.g. http://seerr.home:5055; empty: no requests
  seerrApiKey: '',      // Seerr's API key: the TV can't keep Seerr's sign-in cookie, so calls carry the key and the person's Seerr id
  seerrHomeRow: true,   // Home: a Requests row of what's asked for and not here yet
  sonarrUrl: '',        // Sonarr for single episodes, when the address Seerr has for it doesn't work here; empty: found
  showExplore: true,     // Explore (Plex Discover suggestions) in the Home top bar
  audioChannels: 'original', // most audio channels sent to the TV: 'original', '6' (5.1) or '2' (stereo); more is converted
  osdSummary: 'off',     // the player's controls: the summary under the title: 'off', 'paused' (only while paused) or 'always'
  osdArt: 'logo',         // ...and beside it the poster ('poster'), or the title's logo in place of its name ('logo')
  streamTags: true,     // the player's controls tag what plays (4K · HEVC · Dolby Vision, EAC3 5.1), and what Plex converts
  castOnPause: true,     // ...and while paused, who's starring (▲ focuses a face, OK opens their page)
  sleeves: false,        // looks to lay over the video, picked in the player's Options
  sleeve: 'off',         // ...the one picked (ui/sleeve.js SLEEVES)
  endsAt: 'credits',     // the player's end time: when the 'credits' roll, or the end of the 'file'
  episodeDate: 'full',   // an episode's release date: 'full', 'month' (and year) or 'year'
  checkSpecials: false,  // the library check counts missing specials too
  checkSkip: [],         // libraries (keys) the library check leaves out
  displayMode: 'fit',    // video: 'fit' (whole picture, black bars) or 'stretch' (fills the screen)
  fileSubStyle: true,    // subtitles: use the style built into an MKV file (placement, colours) or J-FLIX's style
  recapButton: false,    // YouTube recaps (plex/recap.js): Recap… in a show's menu, Recap of the season before in a season's
  youtubeKey: '',       // YouTube Data API key for finding recaps; empty: asked for on first use
  recapSubs: true,      // recaps: YouTube's captions on (written ones first, else automatic)
  recapSubLanguage: '', // ...in this language (ISO 639-2); '': J-FLIX's preferred language. English if the video hasn't it
  introDb: false,         // fill in missing intro/recap/credits markers from IntroDB (sends the show's IMDb id there)
  chapterMarkers: 'missing', // intro/credits from chapter names: 'missing' (when Plex has none), 'always' or 'off'
  // Chapter names: "Opening" and "Ending" only as the whole name (not "Opening
  // Night", "The Ending"); mid- and post-credits scenes aren't credits.
  introPattern: '\\bintro(?:duction)?\\b|^opening(?: (?:titles?|credits?|theme|song|sequence))?$|\\bmain titles?\\b|^op(?:\\s?\\d+)?$',
  recapPattern: '\\brecap\\b|^previously\\b|^(?:last time|the story so far)\\b',
  creditsPattern: '^(?!.*\\b(?:mid|post)[- ]?credits?\\b)(?:.*\\b(?:credits?|outro|end titles?)\\b|(?:ending(?: (?:theme|song))?|ed(?:\\s?\\d+)?)$)',
};
// Focus style replaced three test-build settings (focusAnim, dimOthers, focusRing).
if (store.get('pref:focusStyle') === undefined && store.get('pref:focusAnim') !== undefined) {
  const anim = store.get('pref:focusAnim');
  store.set('pref:focusStyle', anim === 'magnify' ? 'magnify' : store.get('pref:dimOthers') ? 'spotlight' : anim === 'instant' ? 'instant' : 'slide');
}
for (const k of ['focusAnim', 'dimOthers', 'focusRing']) store.set('pref:' + k, undefined);
if (store.get('pref:focusStyle') === 'instant') { store.set('pref:focusStyle', 'slide'); store.set('pref:focusAnimation', false); }
// Hide watched on Home (on/off) became Hide watched: off, on Home or everywhere.
if (store.get('pref:hideWatched') === undefined && store.get('pref:homeHideWatched') === true) store.set('pref:hideWatched', 'home');
store.set('pref:homeHideWatched', undefined);
// Settings → Library → Hide watched → Everywhere, and what counts as watched
// (seen and not being watched again).
export const hidesWatched = () => pref('hideWatched') === 'all';
export const isWatched = m => m.type === 'show' || m.type === 'season' ? !!m.leafCount && m.viewedLeafCount >= m.leafCount : !!m.viewCount && !m.viewOffset;
// Poster with the controls (on/off) became Title art: off, poster or logo.
if (store.get('pref:osdArt') === undefined && store.get('pref:osdPoster') === true) store.set('pref:osdArt', 'poster');
store.set('pref:osdPoster', undefined);
// Before introSkip there was an on/off autoSkipIntro.
if (store.get('pref:introSkip') === undefined && store.get('pref:autoSkipIntro') === true) store.set('pref:introSkip', 'auto');

export const SKIP_STEPS = [5, 10, 15, 30, 60];
export const AUTOPLAY_STEPS = [0, 5, 10, 15, 30];
export const STILL_WATCHING_STEPS = [0, 1, 2, 3];
export const STILL_WATCHING_EPISODES = [0, 2, 3, 4, 5, 6, 8, 10];
export const HOME_REFRESH_STEPS = [0, 1, 2, 5, 10, 30]; // minutes
export const SCREENSAVER_STEPS = [0, 0.5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60]; // minutes

// Read often (tiles check several per fill), so values are cached; setPref is
// the only writer. prefsVersion() changes on every write, so recycled views can
// tell their content is stale.
const cache = {};
let version = 0;
export function pref(key) {
  if (!(key in cache)) cache[key] = store.get('pref:' + key, DEFAULTS[key]);
  return cache[key];
}
export function prefsVersion() { return version; }

export const DENSITY_STEPS = [5, 6, 7, 8, 9];
export const AUDIO_CHANNELS = { original: 'Original', 6: 'Up to 5.1', 2: 'Stereo' };

// Settings → Playback → Audio channels: does a track with this many channels
// need converting? (0 / unknown channels never do.)
export function overChannelLimit(channels, setting) {
  const limit = setting === '2' ? 2 : setting === '6' ? 6 : 0;
  return !!limit && !!channels && channels > limit;
}
export const SPACING = { tight: 24, normal: 41, spacious: 60 };

// The shows the home Shuffle button mixes, if any.
export function shuffleShows() {
  const s = pref('homeShuffle');
  return (s && s.shows) || [];
}

// Settings → Title pages → Original title (true and false from before it had four ways).
export const ORIGINAL_TITLES = { original: 'As written', latin: 'In Latin letters', both: 'Both', off: 'Off' };
export function originalTitleMode() {
  const v = pref('originalTitle');
  return v === true ? 'original' : v === false ? 'off' : ORIGINAL_TITLES[v] ? v : 'original';
}

export function setPref(key, value) {
  store.set('pref:' + key, value);
  if (value === undefined) delete cache[key]; else cache[key] = value; // undefined: back to the default
  version++;
  if (key === 'badgeStyle' || key === 'tileCorners' || key === 'castShape' || key === 'focusStyle' || key === 'focusAnimation' || key === 'focusGlow' || key === 'scrollSpeed' || key === 'transparencyEffects' || key === 'ratingLogos' || key === 'buttonLabels') applyBadgeStyle();
  if (key === 'textSize') applyTextSize();
}

// Tile looks set by classes on <html>: the watched-badge style and square corners.
export function applyBadgeStyle() {
  document.documentElement.classList.toggle('badge-box', pref('badgeStyle') === 'box');
  document.documentElement.classList.toggle('square-tiles', pref('tileCorners') === 'square');
  document.documentElement.classList.toggle('cast-squares', pref('castShape') === 'rounded');
  const root = document.documentElement;
  const focus = pref('focusStyle');
  root.classList.toggle('no-anim', !pref('focusAnimation'));
  root.classList.toggle('no-glow', !pref('focusGlow'));
  root.classList.toggle('scroll-smooth', pref('scrollSpeed') === 'smooth');
  root.classList.toggle('no-transparency', !pref('transparencyEffects'));
  root.classList.toggle('mono-ratings', pref('ratingLogos') === 'mono');
  root.classList.toggle('btn-icons', pref('buttonLabels') === 'focused');
  root.classList.toggle('btn-icons-only', pref('buttonLabels') === 'never');
  // Pop is Magnify's growing poster without the spread or the dimming (app.css).
  root.classList.toggle('focus-magnify', focus === 'magnify' || focus === 'pop' || focus === 'popThick');
  root.classList.toggle('focus-pop', focus === 'pop' || focus === 'popThick');
  root.classList.toggle('focus-pop-thick', focus === 'popThick');
  root.classList.toggle('focus-glow', focus === 'glow');
  root.classList.toggle('focus-lift', focus === 'lift');
  root.classList.toggle('focus-underline', focus === 'underline');
  root.classList.toggle('focus-corners', focus === 'corners');
  root.classList.toggle('focus-double', focus === 'double');
  root.classList.toggle('dim-others', focus === 'spotlight' || focus === 'magnify');
}

// Overview text scale, read by the hero and detail styles as --ts.
export const TEXT_SIZES = { small: 0.82, medium: 0.92, large: 1 };
export function applyTextSize() {
  const v = TEXT_SIZES[pref('textSize')] || TEXT_SIZES.medium;
  document.documentElement.style.setProperty('--ts', String(v));
}
