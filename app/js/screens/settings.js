// Account, server and diagnostics.
import { TABS } from '../ui/libtabs.js';
import { clearAwardsCache } from '../plex/discover.js';
import { DEV, VERSION } from '../config.js';
import qrcode from '../vendor/qrcode.js';
import { isNewer, newerRelease, knownRelease, showUpdate, showReleaseNotes } from '../ui/update.js';
import { playTheme, stopTheme, setThemeVolume } from '../ui/themeMusic.js';
import { h, toggleClass, setTransform, setText } from '../util/dom.js';
import { pref, setPref, ORIGINAL_TITLES, originalTitleMode, shuffleShows, DENSITY_STEPS, AUDIO_CHANNELS, TEXT_SIZES, SKIP_STEPS, AUTOPLAY_STEPS, HOME_REFRESH_STEPS, SCREENSAVER_STEPS, STILL_WATCHING_STEPS, STILL_WATCHING_EPISODES } from '../util/prefs.js';
import { session, signOut, useServer, signIn } from '../session.js';
import { getServers, connect, probeServer, knownUsers, cachedKnownUsers, cachedAvatar, cacheAvatar } from '../plex/auth.js';
import { listShared, sharedOn, setSharedOn, connectShared } from '../plex/shared.js';
import { loadHomeUsers, switchToUser, isAdmin, homeToken } from '../homeUsers.js';
import { setHud, hudEnabled } from '../ui/hud.js';
import * as router from '../router.js';
import { ServerPicker } from './login.js';
import { error } from '../util/log.js';
import { clockMode, releaseDate } from '../util/format.js';
import { CHECKS, TYPES as CHECK_TYPES, checkState, startCheck, stopCheck, autoFixArtwork, stopAutoFix, recheck, watchCheck } from '../plex/librarycheck.js';
import { HubScreen } from './hub.js';
import { itemMenu, openItem } from '../nav.js';
import { episodeTitle } from '../ui/tile.js';
import { QUALITIES, qualityLabel } from '../util/quality.js';
import * as store from '../util/store.js';
import { accentName, accents, setAccent, accentIndex, THEMES, ROLES, themeId, themeIds, themeName, setTheme, customTheme, setCustomColor, copyIntoCustom, ambientOn, setAmbient, toHsb, fromHsb } from '../ui/theme.js';
import { useAmbience, refreshAmbience } from '../ui/backdrop.js';
import { republishPreview, previewChoices, PREVIEW_MAX } from '../platform/preview.js';
import { showMenu, showPrompt } from '../ui/menu.js';
import { UI_SIZES } from '../util/screen.js';
import { showScreensaver } from '../ui/screensaver.js';
import { FOCUS_STYLES } from '../ui/focusfx.js';
import { CAROUSEL_SOURCES, MIN_SCORES, RELEASED, hiddenCount, clearHidden } from '../ui/carousel.js';
import { shelves, barShelves, homeRows, setHomeRows, arrangeHubs, exploreRows, setExploreRows, arrangeExploreHubs, withShelfRows, setShelfOnHome, moveShelf, unpinShelf } from '../util/shelves.js';
import { exploreHubList } from '../plex/discover.js';
import * as icons from '../ui/icons.js';
import { SUB_SIZES, SUB_COLOURS, SUB_POSITIONS, SUB_BACKS, SUB_BACK_CLASS, SUB_FONTS, SUB_WEIGHTS, loadSubStyle, saveSubStyle } from '../player/substyle.js';
import { topBar, setTopBar, arrangeNav, NAV_ICONS, UNHIDEABLE } from '../util/topbar.js';
import { smartRowList, SMART_KINDS, EARLY } from '../plex/smartrows.js';
import { airingRowList } from '../plex/airing.js';
import * as seerr from '../plex/seerr.js';
import { LANGUAGES, languageName } from '../player/tracks.js';
import { trackSettings, setTrackSetting, languageList, tagName, SUBTITLE_MODES, SDH_MODES, FORCED_MODES } from '../plex/tracklangs.js';
import { SKY_BANDS, zoneBand } from '../ui/nightsky.js';
import { createSettingPreview, hasSettingPreview } from '../ui/settingsPreview.js';
import { RATING_SOURCES, ratingConfig } from '../ui/ratings.js';
import { PARENTAL_TYPES, PARENTAL_RATINGS, promptParentalCode, verifyParental } from '../ui/parental.js';

const SKIPS = { button: 'Show a button', auto: 'Skip automatically', off: 'Off' };
const DISPLAYS = { fit: 'Fit (whole picture)', stretch: 'Stretch (fill the screen)' };
const CHAPTER_MARKERS = { missing: 'When Plex has none', always: 'Always', off: 'Off' };
const SAVER_STYLES = { logo: 'J-FLIX logo', dvd: 'DVD logo', backdrops: 'Backdrops', posters: 'Posters', photos: 'Photos', pipes: '3D Pipes', starfield: 'Starfield', beziers: 'Bezier curves', scenes: 'Ambient scenes' };
const SAVER_LAYOUTS = { single: 'Single featured', collage: 'Collage' };
// Night sky: Auto names the band the time zone gives.
const nightSkies = () => Object.assign({ auto: 'Auto (' + SKY_BANDS[zoneBand()].name + ')' },
  ...Object.keys(SKY_BANDS).map(k => ({ [k]: SKY_BANDS[k].name })));
const SAVER_SCENES = { random: 'Random', aurora: 'Northern lights', nebula: 'Nebula', plasma: 'Silk', fireflies: 'Fireflies', lava: 'Lava lamp', waves: 'Wave machine', pool: 'Pool', blackhole: 'Black hole' };
const TEXT_LABELS = { small: 'Small', medium: 'Medium', large: 'Large' };
const CLOCKS = { 24: '24-hour', 12: '12-hour', off: 'Off' };
const MUSIC_ART_ACCENT = { all: 'On (All)', text: 'On (Text Highlights)', waveform: 'On (Waveform)', off: 'Off' };
const CLOCK_ORDER = ['24', '12', 'off'];
const VIEWS = { grid: 'Grid', list: 'List' };
const ACTIONS = { play: 'Play', page: 'Open details' };
const UI_SOUNDS = { quiet: 'Quiet', normal: 'Normal', loud: 'Loud' };
const UI_SOUNDS_MODE = { none: 'None', all: 'All', confirm: 'Enter / Back' };
const SPACINGS = { tight: 'Tight', normal: 'Normal', spacious: 'Spacious' };
const EPISODE_ART = { series: 'Show poster', season: 'Season poster', thumb: 'Episode picture (wide rows)' };
const HOME_TRAILERS = { on: 'On', muted: 'On (Muted)', off: 'Off' };
const SHUFFLE_MODES = { unwatched: 'Unwatched Movies', all: 'All Movies', unwatchedShows: 'Unwatched TV Shows', allShows: 'All TV Shows', anything: 'Anything' };

// The subtitle preview's backdrop: a random movie's or show's, one per app
// run, so going in and out doesn't swap it.
let backdropOnce = null;
function previewBackdrop() {
  if (!backdropOnce) {
    backdropOnce = (async () => {
      const server = session.server;
      const libs = await server.sections();
      const lib = libs[Math.floor(Math.random() * libs.length)];
      if (!lib) return '';
      const mc = await server.get('/library/sections/' + lib.key + '/all', {
        type: lib.type === 'show' ? 2 : 1, sort: 'random', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 1,
      });
      const m = (mc.Metadata || [])[0];
      return m && m.art ? server.image(m.art, 1280, 720) : '';
    })().catch(e => { error('subtitle preview backdrop failed', e); backdropOnce = null; return ''; });
  }
  return backdropOnce;
}

const BLEND_TIMES = { 5: '5 seconds', 10: '10 seconds', 15: '15 seconds', 20: '20 seconds', 25: '25 seconds', 30: '30 seconds' };
const CHECK_HELP = {
  match: 'Titles Plex couldn\'t identify. OK on one opens its menu, with Fix match.',
  poster: 'Titles without a poster or cover. OK on one opens its menu, to pick one.',
  art: 'Movies, shows and artists without a background picture.',
  logo: 'Movies and shows without a title logo.',
  summary: 'Movies, shows and artists with nothing written about them.',
};

export function SettingsScreen() {
  const el = h('div', 'screen settings');
  const ambience = useAmbience();
  // Three levels of short lists on the right (the
  // categories, a category's sections with their values in short, then a
  // section's settings), and on the left the focused one's icon, large, with
  // what it's about under it (on a setting, its help line). Subtitles shows a
  // preview of their look instead of the icon. ▲▼ move, OK goes in (or
  // flips, steps or opens a list), ◀▶ change the focused value, Back comes out.
  const titleBar = h('div', 'settings-titlebar', el);
  const eyebrow = h('div', 'settings-eyebrow', titleBar);
  const titleEl = h('h1', 'settings-title', titleBar);
  const side = h('div', 'settings-side', el);
  const sideIcon = h('div', 'settings-icon', side);
  const preview = h('div', 'settings-preview', side);
  const stage = h('div', 'settings-stage', preview);
  const previewImg = h('img', 'settings-preview-img', stage);
  const previewSubs = h('div', 'subs', stage);
  h('span', 'subs-text', previewSubs).textContent = 'Subtitles will look like this,\nhere and in the player';
  const sideQr = h('div', 'settings-qr', side);
  const livePreview = createSettingPreview(side);
  // Play a sample show's theme tune while Theme music volume is focused.
  let themePreviewOn = false;
  let themeSample = undefined; // undefined = not fetched yet, null = none found
  let themePreviewGen = 0;
  function syncThemePreview(on) {
    if (on === themePreviewOn) return;
    themePreviewOn = on;
    const gen = ++themePreviewGen;
    if (!on) { stopTheme(); return; }
    if (themeSample) { playTheme(themeSample); return; }
    if (themeSample === null || !session.server) return;
    session.server.sections().then(async secs => {
      for (const s of (secs || []).filter(x => x.type === 'show')) {
        const { items } = await session.server.items(s.key, 0, 25, { type: 2 });
        const found = (items || []).find(m => m && m.theme);
        if (found) { themeSample = found; break; }
      }
      if (themeSample === undefined) themeSample = null;
      if (themePreviewOn && gen === themePreviewGen && themeSample) playTheme(themeSample);
    }).catch(() => {});
  }
  const sideText = h('div', 'settings-side-text', side);
  const foot = h('div', 'settings-foot', el); // fixed at the bottom, under the left side
  foot.textContent = 'J-FLIX ' + VERSION + (DEV ? ' (dev)' : '') + ' for Samsung TV  ·  ' + (session.server ? session.server.uri.replace(/X-Plex-Token=.*/, '') : '');
  const clip = h('div', 'settings-clip', el);
  const list = h('div', 'settings-list', clip);

  let level = 'cats'; // 'cats', 'sections', 'rows', 'servers' or 'check'
  let checkFrom = null; // where the library check was opened from
  let catIndex = 0;
  let secIndex = 0;
  let sections = [];
  let index = 0;
  let items = [];
  let seerrCheck = ''; // Library → Requests: who Seerr knows us as, or why not
  let sonarrCheck = '';

  // Playback, Home, Library, Title pages, Appearance, Screensaver,
  // Account and About. A category's headings are its sections (sub headings stay
  // inside one); single: one section, its settings straight away.
  const tip = (row, help) => Object.assign(row, { help });
  const sample = tip; // a subtitle look row (the section shows the preview)
  const CATEGORIES = [
    { name: 'Playback', icon: icons.playRect, blurb: 'Picture, sound, subtitles, skipping and what plays next.', rows: () => [
      { heading: 'Video' },
      tip({ label: 'Streaming quality', value: qualityLabel(pref('quality')), run: pickQuality, adjust: moveQuality },
        'Original plays the file as it is. A lower quality makes Plex convert it, for a slow connection.'),
      tip(cycleRow('Display', 'displayMode', DISPLAYS), 'Fit shows the whole picture with bars if needed. Stretch fills the screen.'),
      tip(toggleRow('Sleeves', 'sleeves'), 'Looks to lay over the picture: dimmed, warm, cool, dark edges, film grain or projector. Pick one while a video plays: Options (the gear), then Sleeves.'),
      tip({ label: 'Playback info', value: store.get('playbackInfo', false) ? 'On' : 'Off', preview: 'playbackInfo', toggle: true, run: () => { store.set('playbackInfo', !store.get('playbackInfo', false)); build(); } },
        'A box in the player with the file, the stream and what\'s being converted.'),
      tip(toggleRow('Stream tags', 'streamTags'), 'Tags at the bottom left of the player\u2019s controls: the picture, sound and subtitles playing, and when Plex converts one, what it plays as and what it was.'),
      tip(cycleRow('End time', 'endsAt', { credits: 'When the credits roll', file: 'End of the file' }), 'The time shown in the player: “Credits roll at”, or “Ends at”. A video without a mark for its credits shows when it ends.'),
      { heading: 'Audio' },
      ...trackRows('audio'),
      tip(cycleRow('Audio channels', 'audioChannels', AUDIO_CHANNELS), 'The most channels sent to the TV. More than this is mixed down by Plex.'),
      { heading: 'Music player' },
      tip(toggleRow('Waveform progress bar', 'musicWaveform'), 'Show the song\'s loudness as a waveform. Off: a plain bar.'),
      tip(cycleRow('Album art accent', 'musicArtAccent', MUSIC_ART_ACCENT), 'Tint the music player from the album cover: everything, text highlights only, the waveform only, or off (use J-FLIX\'s accent).'),
      tip(toggleRow('Track info', 'musicTrackInfo'), 'Show the file type, bitrate and year in the music player.'),
      tip(toggleRow('Blend songs', 'musicBlend'), 'The end of a song fades out while the next one fades in.'),
      ...(pref('musicBlend') ? [tip(cycleRow('Longest blend', 'musicBlendTime', BLEND_TIMES), 'How long the two songs overlap. Short songs blend for less.')] : []),
      tip({ label: 'Find missing lyrics', value: pref('musicLrclib') ? 'On (sends the song\'s details)' : 'Off', preview: 'musicLrclib', toggle: true, run: () => { setPref('musicLrclib', !pref('musicLrclib')); build(); } },
        'Look on lrclib.net when Plex has no lyrics. This sends the song\'s name, artist, album and length there.'),
      tip(toggleRow('Auto-show lyrics', 'musicAutoLyrics'), 'Open the lyrics pane automatically when a song has lyrics.'),
      { heading: 'Subtitles' },
      ...trackRows('subtitles'),
      sample(subRow('Size', 'size', SUB_SIZES.map(x => x[0])), 'How big subtitles are drawn.'),
      sample(subRow('Colour', 'colour', SUB_COLOURS.map(x => x[0])), 'The colour of the letters.'),
      sample({ label: 'Font', value: SUB_FONTS[loadSubStyle().font][0], run: pickSubFont,
        adjust: dir => { const st = loadSubStyle(); st.font = (st.font + dir + SUB_FONTS.length) % SUB_FONTS.length; saveSubStyle(st); build(); } },
        '◀▶ steps through the fonts. OK lists every font, each name in its own.'),
      sample(subRow('Weight', 'weight', SUB_WEIGHTS.map(x => x[0])), 'Thin to bold letters.'),
      tip(subRow('Position', 'position', SUB_POSITIONS.map(x => x[0])), 'How high on the screen subtitles sit.'),
      sample(subRow('Style', 'back', SUB_BACKS), 'An outline, a shadow or a box behind the letters.'),
      tip({ label: 'Subtitle styling', value: pref('fileSubStyle') ? 'File\u2019s own' : 'J-FLIX',
        toggle: true, run: () => { setPref('fileSubStyle', !pref('fileSubStyle')); build(); } },
        'Use the style built into an MKV file (placement and colours), or always draw subtitles in J-FLIX\u2019s style.'),
      tip({ label: 'After rewinding', value: pref('rewindSubs') ? 'Show them until it\'s back where it was' : 'Off',
        toggle: true, run: () => { setPref('rewindSubs', !pref('rewindSubs')); build(); } },
      'With subtitles off, rewinding shows them until the video is back where it was, for “what did they say?”. Not when you\'ve turned them off for that title, or want them only for other languages.'),
      { heading: 'Skipping' },
      tip(cycleRow('Skip intro', 'introSkip', SKIPS), 'A Skip button over a show\'s intro, or skip it without asking.'),
      tip(cycleRow('Skip credits', 'credits', SKIPS), 'At the final credits: a button to go on, or go on by itself.'),
      // Plex marks intros and credits but never recaps: those come from IntroDB.
      tip(Object.assign(cycleRow('Skip recaps', 'recapSkip', SKIPS), pref('introDb') || pref('recapSkip') === 'off' ? {} : { value: SKIPS[pref('recapSkip')] + '  ·  needs IntroDB' }),
        pref('introDb') || pref('recapSkip') === 'off' ? '“Previously on…” at the start of an episode.'
          : '“Previously on…” at the start of an episode. This needs Fill in from IntroDB (Intro and credits marks) turned on.'),
      tip(cycleRow('Skip ads (recordings)', 'adSkip', SKIPS), 'Ad breaks Plex marked in TV recordings.'),
      tip(stepRow('Skip back', 'skipBack'), 'How far ◀ on the remote jumps back.'),
      tip(stepRow('Skip forward', 'skipForward'), 'How far ▶ on the remote jumps ahead.'),
      { heading: 'Intro and credits marks' },
      tip(cycleRow('From chapter names', 'chapterMarkers', CHAPTER_MARKERS), 'Find intros, recaps and credits by the file\'s chapter names (Intro, Recap, Credits…) when Plex hasn\'t marked them.'),
      tip({ label: 'Fill in from IntroDB', value: pref('introDb') ? 'On (sends the show\'s IMDb id)' : 'Off', toggle: true, run: () => { setPref('introDb', !pref('introDb')); build(); } },
        'Fill in missing intro, recap and credits marks from IntroDB. This sends the show\'s IMDb id there.'),
      { heading: 'Up next' },
      tip(autoplayRow(), 'At the end of an episode, the next one starts after this countdown.'),
      tip(stillWatchingRow(), 'Pause autoplay to ask after this long without a key press.'),
      tip(stillWatchingEpisodesRow(), 'Or ask after this many episodes autoplayed in a row.'),
      tip(trailersRow(), 'Trailers before a movie played from the start.'),
      tip(toggleRow('Pre-roll video', 'cinemaPreroll'), 'Play the server\'s pre-roll video before a movie played from the start.'),
      { heading: 'When paused' },
      tip(cycleRow('Summary with the controls', 'osdSummary', { off: 'Off', paused: 'When paused', always: 'Whenever the controls show' }), 'The story under the title in the player\'s controls.'),
      tip(cycleRow('Title art with the controls', 'osdArt', { off: 'Off', poster: 'Poster', logo: 'Logo' }), 'In the player\'s controls: the poster beside the title, or the title\'s logo in place of its name (its name when it has none).'),
      tip(toggleRow('Cast when paused', 'castOnPause'), 'Paused, who\'s starring shows under the title. ▲ from the seek bar picks a face, OK opens their page.'),
    ] },
    { name: 'Home', icon: icons.home, blurb: 'What J-FLIX opens on, the top bar, Home\'s rows and carousel.', rows: () => [
      { heading: 'Start and menu bar' },
      tip({ label: 'Start on', value: startLabel(), run: () => pickStart(), adjust: moveStart }, 'What J-FLIX opens at launch: Home, Explore, a library or something pinned. ◀▶ steps through them. Back from it goes to Home.'),
      tip(cycleRow('Menu bar', 'menuBar', { top: 'Top', left: 'Left' }), 'Where the main menu lives: along the top of the screen, or down the left, tucked behind a slim line until you press ◀.'),
      ...(pref('menuBar') === 'top' ? [tip(cycleRow('Top menu on Home', 'topBarOnHome', { show: 'Show', hide: 'Hide' }), 'Show the top menu bar on Home, or tuck it behind the top line until you press ▲.')] : []),
      tip({ label: 'Menu items', value: topBarLabel(), chevron: true, run: () => editTopBar() }, 'Order the menu bar\'s entries and hide the ones you don\'t use.'),
      tip(cycleRow('Libraries in bar', 'libsInBar', { fit: 'As many as fit, then a list', list: 'All in one list', scroll: 'All in the bar (scroll)' }), 'Libraries in the top bar: as many as fit with the rest under More, all in one Libraries list, or all in the bar scrolling.'),
      tip(cycleRow('Pinned', 'shelvesInBar', { fit: 'As many as fit, then a list', list: 'All in one list' }), 'Pinned collections and playlists in the top bar: as many as fit, then a list; or all in one list.'),
      tip(cycleRow('Shuffle button plays', 'homeShuffle', SHUFFLE_MODES), 'What the Shuffle button on Home plays.'),
      tip(toggleRow('J-FLIX logo', 'homeLogo'), 'The J-FLIX logo at the top left of Home.'),
      { heading: 'Rows' },
      tip({ label: 'Rows on Home', value: rowsLabel(), chevron: true, run: () => editRows() }, 'Order Home\'s rows, hide some, or add playlists as rows.'),
      tip({ label: 'Rows in Explore', value: exploreRowsLabel(), chevron: true, run: () => editExploreRows() }, 'Order Explore\'s rows or hide ones you don\'t want.'),
      tip(cycleRow('Poster size', 'homeTileSize', { small: 'Small', medium: 'Medium', large: 'Large' }), 'How big the posters and wide pictures in Home\'s rows are.'),
      tip({ label: 'Additional Rows', value: smartRowsLabel(), preview: 'smartRows', chevron: true, run: () => editSmartRows() },
        'J-FLIX\'s own rows: Top 10 this week, Because you watched, moods, film series and Airing rows (Recently aired and Airing soon).'),
      tip(refreshRow(), 'While Home or a library stays on screen, how often it looks for anything new: titles just added, and what you\'ve watched elsewhere. Only when opened: it stays as it was until you come back to it.'),
      tip(cycleRow('Trailers on Home', 'homeTrailers', HOME_TRAILERS), 'Once the focus rests on a film or show, its trailer plays in place of the backdrop, on Home and Recommended.'),
      { heading: 'Carousel' },
      tip(toggleRow('Featured carousel', 'heroCarousel'), 'Large featured titles at the top of Home.'),
      ...(pref('heroCarousel') ? [tip({ label: 'Default behaviour', value: ACTIONS[pref('carouselAction')] || ACTIONS.page, preview: 'carouselAction',
        toggle: true, run: () => { setPref('carouselAction', pref('carouselAction') === 'play' ? 'page' : 'play'); build(); } },
        'OK on a featured title: open its page, or play straight away.'),
        tip({ label: 'Carousel shows', value: carouselSourceLabel(), chevron: true, run: pickCarouselSources }, 'Where the featured titles come from. Pick one or more.'),
        tip(cycleRow('Minimum score', 'carouselMinScore', MIN_SCORES),
          'Only titles the audience rated this high (out of 10). Continue Watching is always in.'),
        tip(cycleRow('Released within', 'carouselReleased', RELEASED), 'Only titles released (or episodes aired) this recently. Continue Watching is always in.'),
        tip({ label: 'Not interested', value: hiddenCount() ? hiddenCount() + (hiddenCount() === 1 ? ' title hidden · OK shows it again' : ' titles hidden · OK shows them again') : 'None hidden',
          run: () => { clearHidden(); build(); } }, 'Titles you marked Not interested (hold OK on a carousel slide) stay out of the carousel.')] : []),
      { heading: 'Ratings and Awards' },
      tip({ label: 'Rating logos', value: pref('homeRatingLogos') === 'mono' ? 'One colour' : 'Colour', preview: 'homeRatingLogos',
        toggle: true, run: () => { setPref('homeRatingLogos', pref('homeRatingLogos') === 'mono' ? 'colour' : 'mono'); build(); } },
        'Colour or one colour for rating logos on Home.'),
      tip({ label: 'Ratings and Awards', value: ratingsLabel('home'), preview: 'homeRatingOrder', chevron: true, run: () => editRatings(0, 'home') },
        'Choose which ratings and awards show on Home, and their order.'),
      { heading: 'Pressing OK' },
      tip({ label: 'Continue Watching', value: ACTIONS[pref('continueWatching')] || ACTIONS.page,
        toggle: true, run: () => { setPref('continueWatching', pref('continueWatching') === 'play' ? 'page' : 'play'); build(); } },
      'OK on a Continue Watching title: open its page, or play straight away.'),
      tip({ label: 'Episodes', value: ACTIONS[pref('episodeAction')] || ACTIONS.page,
        toggle: true, run: () => { setPref('episodeAction', pref('episodeAction') === 'play' ? 'page' : 'play'); build(); } },
      'OK on an episode in Home\'s rows and season grids: open its page, or play it.'),
      { heading: 'The TV\'s home bar' },
      tip({ label: 'J-FLIX tiles', value: pref('previewTiles') === 'poster' ? 'Posters' : 'Wide', preview: 'previewTiles',
        toggle: true, run: () => { setPref('previewTiles', pref('previewTiles') === 'poster' ? 'wide' : 'poster'); republishPreview(); build(); } },
      'The tiles above J-FLIX in the TV\'s home bar.'),
      tip({ label: 'Rows in the home bar', value: previewRowsLabel(), chevron: true, run: pickPreviewRows },
        'Which of Home\'s rows show in the TV\'s home bar, up to ' + PREVIEW_MAX + '. Plex\'s rows stay up to date there even with J-FLIX closed.'),
    ] },
    { name: 'Library', icon: icons.books, blurb: 'How libraries open and look, and watched titles.', rows: () => [
      { heading: 'Opening and layout' },
      tip(cycleRow('Movies open on', 'libraryTabMovies', TABS), 'The tab a movie library opens on.'),
      tip(cycleRow('TV shows open on', 'libraryTabShows', TABS), 'The tab a TV library opens on.'),
      tip(cycleRow('View', 'libraryView', VIEWS), 'A library\'s titles as a grid of posters or a list.'),
      tip(densityRow(), 'How many posters across a library\'s grid.'),
      tip(cycleRow('Spacing', 'gridSpacing', SPACINGS), 'The space between posters in a grid.'),
      { heading: 'Watched' },
      tip(cycleRow('Hide watched', 'hideWatched', { off: 'Off', home: 'On Home', all: 'Everywhere' }),
        'Leave out what you\'ve seen: on Home\'s rows only, or also in libraries, Recommended, collections and a show\'s episodes.'),
      tip(toggleRow('Watched marks', 'showWatched'), 'A check on posters of what you\'ve seen.'),
      tip(toggleRow('Unwatched counts', 'showUnwatchedCount'), 'How many episodes are left, on a show\'s or season\'s poster.'),
      ...requestRows(),
      ...(isAdmin() ? [
        { heading: 'Library check' },
        tip({ label: 'Library check', value: checkState() ? checkState().text : 'Not run yet', chevron: true, run: openCheck },
          'Find missing episodes, and titles without a match, poster, background, logo or synopsis.'),
      ] : []),
    ] },
    { name: 'Title pages', icon: icons.page, blurb: 'What a movie\'s or show\'s page shows.', rows: () => [
      { heading: 'Buttons' },
      tip(cycleRow('Button labels', 'buttonLabels', { always: 'Always', focused: 'On the focused button', never: 'Icons only' }), 'Play, Trailer, Watchlist and the rest as icons with their words; as icons, the focused one showing its words; or as icons only.'),
      { heading: 'Ratings and awards' },
      tip({ label: 'Rating logos', value: pref('ratingLogos') === 'mono' ? 'One colour' : 'Colour', preview: 'ratingLogos',
        toggle: true, run: () => { setPref('ratingLogos', pref('ratingLogos') === 'mono' ? 'colour' : 'mono'); build(); } },
        'Rotten Tomatoes, IMDb and TMDB logos in their colours, or all in one.'),
      tip({ label: 'Ratings and Awards', value: ratingsLabel(), preview: 'ratingOrder', chevron: true, run: () => editRatings() },
        'Order Rotten Tomatoes, IMDb, TMDB and Awards (Oscars for films, Emmys for shows), and hide the ones you don\'t want.'),
      tip(toggleRow('Common Sense Media age', 'showAdvisory'), 'The age Common Sense Media recommends, with its one-line verdict.'),
      tip(cycleRow('Ratings & Reviews row', 'reviews', { both: 'Plex users and critics', users: 'Plex users', critics: 'Rotten Tomatoes critics', off: 'Off' }),
        'Reviews on a title\'s page: from Plex users, Rotten Tomatoes critics, both, or none.'),
      { heading: 'Story' },
      tip({ label: 'Original title', value: ORIGINAL_TITLES[originalTitleMode()], preview: 'originalTitle', run: () => pickFrom('Original title', 'originalTitle', ORIGINAL_TITLES), adjust: moveOriginalTitle },
        'A title\'s name in its own language under its title, when the server has one that differs: as written, in Latin letters (千と千尋の神隠し → Sen to Chihiro no Kamikakushi, from Wikipedia or worked out here), or both.'),
      tip(spoilerRow(), 'For episodes you haven\'t watched to the end: hide their story; blur their pictures too; and their titles too (“Episode 3”). Home\'s trailers skip shows you\'re partway through. An episode\'s page can still show its story.'),
      tip(cycleRow('Episode dates', 'episodeDate', { full: 'Full date', month: 'Month and year', year: 'Year only' }), 'How an episode\'s release date is written.'),
      tip(toggleRow('Missing seasons and episodes', 'showMissing'), 'Seasons and episodes that have aired but aren\'t in your library, greyed in their places.'),
      tip({
        label: 'Single-season shows',
        value: pref('singleSeasonPoster') ? 'Show season poster' : 'Show episodes',
        preview: 'singleSeasonPoster',
        adjust: () => { setPref('singleSeasonPoster', !pref('singleSeasonPoster')); build(); },
        run: () => pickValue('Single-season shows', 'singleSeasonPoster', [
          { value: true, label: 'Show season poster' },
          { value: false, label: 'Show episodes' },
        ]),
      }, 'On a TV show with one season, show its season poster or show its episodes straight away.'),
      { heading: 'Recaps', menu: true },
      tip(toggleRow('Recaps', 'recapButton'), 'YouTube recaps of a season, to pick from up to three. A show\'s menu (hold OK, or ⋯ on its page): Recap… of any season, even one you don\'t have. A season\'s menu: Recap of the season before.'),
      ...(pref('recapButton') ? [tip(textRow('YouTube API key', 'youtubeKey', 'Google Cloud → YouTube Data API v3 → Credentials', null, true),
        'Finding recaps needs a free key: Google Cloud → enable YouTube Data API v3 → Credentials → API key. ◀▶ shows or hides it.'),
        tip(toggleRow('Subtitles', 'recapSubs'), 'YouTube\'s captions on recaps: written ones when the recap has them (CC in the list), else YouTube\'s automatic ones.'),
        tip({ label: 'Subtitle language', value: pref('recapSubLanguage') ? languageName(pref('recapSubLanguage')) : 'As your subtitles (' + languageName(pref('preferredLanguage')) + ')', run: pickRecapLanguage,
          // ◀▶ steps: as your subtitles first, then the languages in the list's order.
          adjust: dir => {
            const order = [''].concat(LANGUAGES.slice().sort((a, b) => a[1].localeCompare(b[1])).map(l => l[0]));
            const i = order.indexOf(pref('recapSubLanguage') || '');
            setPref('recapSubLanguage', order[((i < 0 ? 0 : i) + dir + order.length) % order.length]);
            build();
          } },
          'English when a recap has no captions in this language.')] : []),
      { heading: 'People and sound' },
      tip({ label: 'Cast photos', value: pref('castShape') === 'rounded' ? 'Rounded squares' : 'Circles', preview: 'castShape',
        toggle: true, run: () => { setPref('castShape', pref('castShape') === 'rounded' ? 'round' : 'rounded'); build(); } }, 'The shape of cast and crew photos.'),
      tip(toggleRow('Activity from you and friends', 'showActivity'), 'Who of you and your Plex friends watched a title or put it on their Watchlist. On your own server, everyone who watched it there.'),
      tip(toggleRow('Theme music', 'themeMusic'), 'A show\'s theme tune plays quietly on its pages.'),
      ...(pref('themeMusic') ? [tip({
        label: 'Theme music volume',
        value: (Number(pref('themeMusicVolume')) || 35) + '%',
        themePreview: true,
        adjust: dir => {
          const cur = Number(pref('themeMusicVolume')) || 35;
          const next = Math.max(5, Math.min(100, Math.round(cur / 5) * 5 + dir * 5));
          if (next !== cur) { setPref('themeMusicVolume', next); setThemeVolume(); build(); }
        },
        run: () => pickValue('Theme music volume', 'themeMusicVolume', [10, 20, 35, 50, 70, 85, 100].map(v => ({ value: v, label: v + '%' })), () => setThemeVolume()),
      }, 'How loud a show\'s theme tune plays on its pages.')] : []),
    ] },
    { name: 'Appearance', icon: icons.palette, blurb: 'Colours, size and text, focus, posters and badges.', rows: () => themeRows().concat([
      { heading: 'Size and text' },
      // Takes a restart to lay everything out again; OK applies the choice.
      tip({ label: 'Interface size', value: UI_SIZES[pendingSize] + (pendingSize !== Number(pref('uiSize')) ? '  ·  pick one to restart' : ''),
        adjust: dir => { const k = Object.keys(UI_SIZES).map(Number).sort((a, b) => b - a); pendingSize = k[Math.max(0, Math.min(k.length - 1, k.indexOf(pendingSize) + dir))]; build(); },
        run: () => pickValue('Interface size', pendingSize, Object.keys(UI_SIZES).map(Number).sort((a, b) => b - a).map(s => [s, UI_SIZES[s]]),
          v => { pendingSize = v; if (v !== Number(pref('uiSize'))) { setPref('uiSize', v); location.reload(); } }) },
      'Everything larger for across the room, or smaller up close. ◀▶ steps, OK lists them: the one you pick restarts with it.'),
      tip({ label: 'Text size', value: TEXT_LABELS[pref('textSize')] || 'Medium', preview: 'textSize', run: () => pickFrom('Text size', 'textSize', TEXT_LABELS), adjust: moveTextSize }, 'The size of summaries and longer text.'),
      tip({ label: 'Clock', value: CLOCKS[clockMode()], preview: 'clock', run: () => pickValue('Clock', clockMode(), CLOCK_ORDER.map(k => [k, CLOCKS[k]]), v => store.set('clock', v)),
        adjust: dir => { const i = CLOCK_ORDER.indexOf(clockMode()); store.set('clock', CLOCK_ORDER[(i + dir + CLOCK_ORDER.length) % CLOCK_ORDER.length]); build(); } },
        'The clock in the corner: 24-hour, 12-hour or none.'),
      ...(clockMode() !== 'off' ? [tip(toggleRow('Clock on title pages', 'clockOnDetails'), 'The clock on movie, show and episode pages too.')] : []),
      { heading: 'Focus' },
      tip(cycleRow('Row focus', 'rowFocus', { left: 'Fixed on the left', middle: 'Follows to the middle' }),
        'Where the focused tile sits in a row: fixed on the left while the row slides (as Plex), or moving to the middle.'),
      tip(cycleRow('Focus style', 'focusStyle', FOCUS_STYLES), 'How the focused tile stands out.'),
      tip(toggleRow('Focus animation', 'focusAnimation'), 'The focus glides from tile to tile instead of jumping.'),
      tip(cycleRow('Row scroll', 'scrollSpeed', { fast: 'Fast', smooth: 'Smooth' }), 'How quickly rows glide up and down on Home and Recommended.'),
      tip(toggleRow('Scroll long titles', 'scrollTitles'), 'A title too long to fit, on the focused poster or at the top of a menu, scrolls round so you can read it all. Off: it ends in “…”.'),
      tip(toggleRow('Border glow', 'focusGlow'), 'A soft glow around the focused tile\'s border.'),
      tip(toggleRow('Transparency effects', 'transparencyEffects'), 'Soft fades along the edges of rows, the top bar and scrollable lists.'),
      { heading: 'Posters and badges' },
      tip({ label: 'Poster corners', value: pref('tileCorners') === 'square' ? 'Square' : 'Rounded', preview: 'tileCorners',
        toggle: true, run: () => { setPref('tileCorners', pref('tileCorners') === 'square' ? 'rounded' : 'square'); build(); } }, 'Rounded or square corners on posters.'),
      tip({ label: 'Badge style', value: pref('badgeStyle') === 'box' ? 'Corner box' : 'Rounded', preview: 'badgeStyle',
        toggle: true, run: () => { setPref('badgeStyle', pref('badgeStyle') === 'box' ? 'pill' : 'box'); build(); } }, 'The look of counts and episode numbers on posters.'),
      tip(cycleRow('Episode artwork', 'episodeArt', EPISODE_ART), 'What an episode shows in rows: its show\'s or season\'s poster, or its own picture (wide rows).'),
      tip(toggleRow('Episode numbers', 'showEpisodeNumber'), 'S1 · E3 on episode posters.'),
      { heading: 'Sound' },
      tip(cycleRow('Sound cues', 'uiSoundsMode', UI_SOUNDS_MODE), 'Which button presses play a sound: none, all, or only Enter and Back.'),
      tip(cycleRow('UI sounds', 'uiSounds', UI_SOUNDS), 'Volume of interface clicks. Through a soundbar they can lag; the TV speakers are instant.'),
    ]) },
    { name: 'Screensaver', icon: icons.saverTv, blurb: 'J-FLIX\'s own screensaver.', single: true, rows: () => [
      tip(Object.assign(screensaverRow(), { preview: 'screensaverLogo' }), 'How long J-FLIX waits without a key press before its screensaver.'),
      tip({ label: 'Style', value: SAVER_STYLES[pref('screensaverLogo')] || 'J-FLIX logo', preview: 'screensaverLogo', run: () => pickFrom('Style', 'screensaverLogo', SAVER_STYLES), adjust: moveSaverStyle }, 'What the screensaver shows.'),
      ...(/^(posters|photos)$/.test(pref('screensaverLogo')) ? [tip(cycleRow('Layout', 'screensaverLayout', SAVER_LAYOUTS), 'One featured picture at a time, or a wall of them.')] : []),
      ...(pref('screensaverLogo') === 'photos' ? [tip({ label: 'Photo library', value: photoLibLabel(), run: pickPhotoLib, adjust: movePhoto }, 'Which Plex photo library to show, or all of them. ◀▶ steps through them.')] : []),
      ...(/^(backdrops|posters|photos)$/.test(pref('screensaverLogo')) ? [
        tip(toggleRow('Title and clock', 'screensaverText'), 'The title and the time over the pictures.'),
        tip(toggleRow('Bottom gradient', 'screensaverGradient'), 'A dark fade along the bottom so the title and clock stay easy to read.'),
      ] : []),
      ...(pref('screensaverLogo') === 'scenes' ? [{ label: 'Scene', value: SAVER_SCENES[pref('screensaverScene')] || 'Random', preview: 'screensaverScene', run: () => pickFrom('Scene', 'screensaverScene', SAVER_SCENES), adjust: moveSaverScene }] : []),
      ...(pref('screensaverLogo') === 'scenes' && /^(random|fireflies)$/.test(pref('screensaverScene'))
        ? [tip(cycleRow('Night sky', 'nightSky', nightSkies()), 'The stars over the Fireflies meadow, as they are tonight where you are: by the TV\'s time zone, or a part of the world.')] : []),
      tip({ label: 'Preview', value: 'Any key to exit', preview: 'screensaverLogo', run: () => showScreensaver() }, 'See it now.'),
    ] },
    { name: 'Parental Controls', icon: icons.lock, blurb: 'Ask for a code before playing titles with selected content ratings.', single: true, rows: () => parentalRows() },
    { name: 'Account', icon: icons.person, blurb: 'Servers, users, signing out and resetting.', single: true, rows: () => [
      // A Home user who isn't the admin sees these but can't change them.
      tip({ label: 'Servers', value: session.server ? session.server.name : '—', chevron: true, run: () => { level = 'servers'; index = 0; build(); } },
        'Choose your primary Plex server and enable or disable other servers.'),
      tip({ label: 'Libraries', value: librariesLabel(), chevron: true, run: () => editLibraries() },
        'Choose which libraries from your server appear in J-FLIX, and their order. Includes movies, TV shows, photos, music and more.'),
      // Plex Home: only when the Home has more than one user.
      ...(home.length > 1 ? [
        tip({ label: 'User', value: session.user ? session.user.title : '—', action: 'Switch', chevron: true, run: pickUser },
          'Each Plex Home user has their own watch history, Continue Watching and settings.'),
        ...(isAdmin() ? [tip(toggleRow('Choose user at start', 'pickUserAtStart'), 'Ask “Who\'s watching?” each time J-FLIX opens.')] : []),
      ] : []),
      isAdmin() ? tip({ label: 'Signed in as', value: session.user ? session.user.title : '—', chevron: true, run: confirmSignOut, action: 'Sign out' }, 'OK signs out of Plex on this TV.')
        : tip({ label: 'Signed in as', value: session.user ? session.user.title : '—', run: () => {} }, 'The Plex account J-FLIX uses.'),
      ...(isAdmin() ? [
        tip({ label: 'Delete in the item menu', value: pref('allowDelete') ? 'Movies and episodes, their files too' : 'Off',
          toggle: true, run: () => { setPref('allowDelete', !pref('allowDelete')); build(); } },
        '“Delete…” in the item menu of movies and episodes. It deletes their files from the server too.'),
      ] : []),
      tip(toggleRow('Shared server icon', 'serverDot'),
        'A small people icon in the shared server\u2019s colour on the posters of its titles, and whose server it is on their pages, so you can tell them from yours.'),
      { heading: 'Reset' },
      tip({ label: 'Clear cache', value: cacheSummary().label, chevron: true, run: confirmClearCache },
        cacheSummary().tip),
      tip({ label: 'Reset all settings', value: 'Back to the defaults', chevron: true, run: confirmResetSettings }, 'Everything in Settings as it came. You stay signed in.'),
      tip({ label: 'Reset menu bar and Home rows', value: 'For ' + (session.user ? session.user.title : 'this user'), chevron: true, run: confirmResetLayout },
        'The usual top bar and Home rows, nothing hidden. What you pinned stays pinned.'),
    ] },
    // Focusing a row with qr shows that link as a code on the left, for a phone to scan.
    { name: 'About', icon: icons.info, blurb: 'The version and the source code.', single: true, rows: () => [
      tip({ label: 'Version', value: VERSION + (DEV ? ' (dev)' : ''), run: () => {} }, 'J-FLIX for Samsung TV.'),
      tip({ label: 'Release notes', value: 'All versions', chevron: true, run: showReleaseNotes }, 'What changed in each version of J-FLIX.'),
      tip({ label: 'Updates', value: updateLabel(), chevron: true, run: checkUpdate }, 'OK looks on GitHub for a newer J-FLIX and shows what\'s new in it.'),
      tip(toggleRow('Check for updates', 'updateCheck'), 'Look for a newer J-FLIX when it starts, at most twice a day, and say once when there is one.'),
      tip({ label: 'Source code', value: 'github.com/ChickenTenderer/J-FLIX', run: () => {}, qr: 'https://github.com/ChickenTenderer/J-FLIX' },
        'J-FLIX is free and open source. Releases, changes and bug reports are on GitHub.'),
      tip({ label: 'Support J-FLIX', value: 'ko-fi.com/chickentenderer', run: () => {}, qr: 'https://ko-fi.com/chickentenderer' },
        'Scan to buy Thor and Taco some toys and help keep J-FLIX going.'),
      tip({ label: 'Performance overlay', value: hudEnabled() ? 'On' : 'Off', preview: 'hud', toggle: true, run: () => { setHud(!hudEnabled()); build(); } },
        'Frames per second, the slowest frame and how fast a key press shows, in a corner of the screen.'),
      tip({ label: 'Recommended Settings', value: 'Apply preset', chevron: true, run: confirmRecommendedSettings },
        'Applies the recommended J-FLIX settings. Your account, server and libraries stay as they are.'),
    ] },
  ];

  // Each section's icon, by its heading (a category's own icon otherwise).
  const SECTION_ICONS = {
    Video: icons.tv, Audio: icons.audio, Subtitles: icons.subtitles, Skipping: icons.forward,
    'Intro and credits marks': icons.marks, 'Up next': icons.upNext, 'When paused': icons.pauseRect,
    'Start and top bar': icons.menubar, Rows: icons.rowsIcon, Carousel: icons.stack, 'Pressing OK': icons.hand,
    'The TV\'s home bar': icons.homeBar, 'Opening and layout': icons.grid3, Watched: icons.eye,
    'Ratings and awards': icons.star, Story: icons.book, Recaps: icons.restart, 'Requests (Seerr)': icons.plusCircle, 'People and sound': icons.people,
    Theme: icons.palette, 'Size and text': icons.textSize, Focus: icons.scope, 'Posters and badges': icons.picture,
    'Starting up': icons.sparkles, Sound: icons.audio, 'Library check': icons.search,
  };

  // A category's sections: its rows split at each heading (rows before the
  // first, a section named as the category).
  function sectionsOf(cat) {
    const all = cat.rows();
    if (cat.single) return [{ name: cat.name, icon: cat.icon, rows: all }];
    const out = [];
    all.forEach(r => {
      if (r.heading && !r.sub) { out.push({ name: r.heading, icon: SECTION_ICONS[r.heading] || cat.icon, menu: !!r.menu, rows: [] }); return; }
      if (!out.length) out.push({ name: cat.name, icon: cat.icon, rows: [] });
      out[out.length - 1].rows.push(r);
    });
    return out.filter(sec => sec.rows.some(r => !r.heading));
  }

  const single = () => sections.length === 1;
  // A section with just one setting (Buttons, Sound…) is listed as that
  // setting, changed in place, rather than a level of its own. Never flatten a
  // section whose sole row is an On/Off toggle (Carousel, Recaps, Requests…):
  // toggling it on reveals more rows, so flattening it would force two Enters
  // to open the section.
  const lone = sec => {
    if (sec.menu) return null;
    const rows = sec.rows.filter(r => !r.heading);
    return rows.length === 1 && rows.length === sec.rows.length && !rows[0].toggle ? rows[0] : null;
  };
  const inPlace = it => it && it.adjust && (level === 'rows' || level === 'servers' || level === 'check' || it.lone);

  function enterCategory(i) {
    catIndex = i;
    secIndex = 0;
    sections = sectionsOf(CATEGORIES[i]);
    level = single() ? 'rows' : 'sections';
    index = 0;
    build();
  }

  function enterSection(i) {
    secIndex = i;
    level = 'rows';
    index = 0;
    build();
  }

  function build() {
    const cat = CATEGORIES[catIndex];
    sections = sectionsOf(cat);
    secIndex = Math.max(0, Math.min(secIndex, sections.length - 1));
    if (level === 'cats') items = CATEGORIES.map((c, i) => ({ label: c.name, value: '', chevron: true, run: () => enterCategory(i) }));
    else if (level === 'sections') items = sections.map((sec, i) => lone(sec) ? Object.assign(lone(sec), { lone: true }) : { label: sec.name, value: '', chevron: true, run: () => enterSection(i) });
    else if (level === 'servers') items = serverRows();
    else if (level === 'check') items = checkRows();
    else items = sections[secIndex] ? sections[secIndex].rows : [];
    const inSection = level === 'rows' && !single();
    setText(eyebrow, level === 'servers' || level === 'check' ? cat.name : inSection ? cat.name : '');
    setText(titleEl, level === 'cats' ? 'Settings' : level === 'servers' ? 'Servers' : level === 'check' ? 'Library check' : inSection ? sections[secIndex].name : cat.name);
    list.innerHTML = '';
    index = Math.max(0, Math.min(index, items.length - 1));
    if (items[index] && items[index].heading) index = nextRow(index, 1);
    // On / Off rows: ◀▶ flip them too, as OK does.
    items.forEach(it => { if (it.toggle && !it.adjust) it.adjust = () => it.run(); });
    items.forEach(it => {
      if (it.heading) { it.el = h('div', 'setting-head', list); it.el.textContent = it.heading; return; }
      it.el = h('div', 'setting' + (inPlace(it) ? ' setting-adjust' : ''), list);
      if (it.avatar) {
        const av = h('span', 'setting-avatar', it.el);
        it.avatarEl = av;
        h('span', 'setting-initial', av).textContent = it.avatar.initial;
        if (it.avatar.thumb) {
          av._thumb = it.avatar.thumb;
          const img = h('img', '', av);
          img.alt = '';
          img.onerror = () => { img.remove(); av._thumb = ''; };
          img.src = cachedAvatar(it.avatar.thumb);
          cacheAvatar(it.avatar.thumb);
        }
      }
      h('span', 'setting-label', it.el).textContent = it.label;
      const value = h('span', 'setting-value', it.el);
      if (it.status) it.dotEl = h('i', 'picker-dot ' + it.status, value);
      if (it.adjust) h('i', 'setting-step', value).innerHTML = icons.chevronLeft;
      h('span', 'setting-text', value).textContent = it.value + (it.action ? '  ·  ' + it.action : '');
      if (it.adjust) h('i', 'setting-step', value).innerHTML = icons.chevronRight;
      if (it.slider) {
        // A colour track under the row with a marker at the value (Hue, Saturation, Brightness).
        const bar = h('i', 'setting-bar', it.el);
        bar.style.background = it.slider.track;
        h('i', 'setting-thumb', bar).style.left = (it.slider.pos * 100).toFixed(1) + '%';
      }
      if (it.swatches) {
        const row = h('span', 'swatches', value);
        it.swatches.forEach(sw => {
          const dot = h('i', 'swatch' + (sw.on ? ' on' : ''), row);
          dot.style.background = sw.hex;
        });
      }
      if (it.chevron) h('i', 'setting-chevron', value).innerHTML = icons.chevronRight;
    });
    render();
  }

  // Hide spoilers: Off, Summaries, + pictures, + titles (three prefs, each
  // level adding to the one before).
  function spoilerRow() {
    const keys = ['hideSpoilers', 'spoilerPictures', 'spoilerTitles'];
    const names = ['Off', 'Summaries', 'Summaries and pictures', 'Summaries, pictures and titles'];
    const level = () => { let n = 0; while (n < keys.length && pref(keys[n])) n++; return n; };
    const set = n => {
      keys.forEach((k, i) => setPref(k, i < n));
      republishPreview(); // the TV's home bar blurs pictures and titles too
    };
    const move = dir => { set((level() + dir + names.length) % names.length); build(); };
    return { label: 'Hide spoilers', value: names[level()], preview: 'hideSpoilers',
      run: () => pickValue('Hide spoilers', level(), names.map((n, i) => [i, n]), set), adjust: move };
  }

  // Seconds the player's skip buttons jump; ◀▶ steps through SKIP_STEPS.
  function stepRow(label, key) {
    const move = dir => {
      const i = Math.max(0, SKIP_STEPS.indexOf(pref(key)));
      setPref(key, SKIP_STEPS[(i + dir + SKIP_STEPS.length) % SKIP_STEPS.length]);
      build();
    };
    return { label, value: pref(key) + ' seconds', run: () => pickValue(label, pref(key), SKIP_STEPS.map(s => [s, s + ' seconds']), v => setPref(key, v)), adjust: move };
  }

  // Overview text on Home and the show, season and episode pages.
  function moveTextSize(dir) {
    const keys = Object.keys(TEXT_SIZES);
    const i = Math.max(0, keys.indexOf(pref('textSize')));
    setPref('textSize', keys[Math.max(0, Math.min(keys.length - 1, i + dir))]);
    build();
  }

  // Settings → Theme. Presets switch on ◀▶ (live). Custom adds an editor: pick
  // a colour with ◀▶ on "Edit", then Hue, Saturation and Brightness on ◀▶
  // (the screen itself is the preview), or copy a preset in with "Start from".
  let pendingSize = UI_SIZES[pref('uiSize')] ? Number(pref('uiSize')) : 100; // Interface size, before OK
  let editRole = 'bg';
  let copyFrom = 'jflix';
  const HSB_STEP = { h: 10, s: 5, b: 2 };
  const HSB_MAX = { h: 360, s: 100, b: 100 };
  // The exact values being edited: re-deriving them from the rounded hex each
  // step would drift (and lose the hue of a grey).
  let editing = { role: '', hex: '', hsb: null };
  function themeRows() {
    const ids = themeIds();
    const moveTheme = dir => { setTheme(ids[(ids.indexOf(themeId()) + dir + ids.length) % ids.length]); build(); };
    const rows = [
      { heading: 'Theme' },
      { label: 'Theme', value: themeName(), preview: 'theme', run: () => pickValue('Theme', themeId(), ids.map(id => [id, id === 'custom' ? 'Custom' : THEMES[id].name]), v => setTheme(v)), adjust: moveTheme },
      { label: 'Background', value: ambientOn() ? 'Artwork colours' : 'Theme colour', preview: 'theme', toggle: true, run: () => { setAmbient(!ambientOn()); build(); } },
      tip({ label: 'Corner gradient', value: pref('themeGradient') ? 'On' : 'Off', preview: 'theme', toggle: true,
        run: () => { setPref('themeGradient', !pref('themeGradient')); refreshAmbience(); build(); } },
        'A subtle lighter glow in the top-left corner over the theme colour. On by default; off on OLED for true black.'),
      // ◀▶ or OK cycles through swatches directly (live preview, no menu).
      { label: 'Accent colour', value: accentName(), preview: 'theme', swatches: accents(),
        run: () => { setAccent(accentIndex() + 1); build(); },
        adjust: dir => { setAccent(accentIndex() + dir); build(); } },
    ];
    if (themeId() !== 'custom') {
      rows.push({ label: 'Customise', value: 'Make your own from ' + themeName(), preview: 'theme', chevron: true, run: () => { setTheme('custom'); build(); } });
      return rows;
    }
    const c = customTheme();
    const roles = Object.keys(ROLES);
    const moveRole = dir => { editRole = roles[(roles.indexOf(editRole) + dir + roles.length) % roles.length]; build(); };
    rows.push({ heading: 'Custom colours', sub: true });
    rows.push({ label: 'Edit', value: ROLES[editRole] + '  ' + c[editRole], preview: 'theme', run: () => pickValue('Edit', editRole, optionsOf(ROLES), v => { editRole = v; }), adjust: moveRole,
      swatches: roles.map(r => ({ hex: c[r], on: r === editRole })) });
    if (editing.role !== editRole || editing.hex !== c[editRole]) editing = { role: editRole, hex: c[editRole], hsb: toHsb(c[editRole]) };
    const hsb = editing.hsb;
    // Each slider's track shows what moving along it does to the colour.
    const tracks = {
      h: 'linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
      s: 'linear-gradient(90deg, ' + fromHsb({ h: hsb.h, s: 0, b: hsb.b }) + ', ' + fromHsb({ h: hsb.h, s: 100, b: hsb.b }) + ')',
      b: 'linear-gradient(90deg, #000, ' + fromHsb({ h: hsb.h, s: hsb.s, b: 100 }) + ')',
    };
    [['h', 'Hue', v => v + '°'], ['s', 'Saturation', v => v + '%'], ['b', 'Brightness', v => v + '%']].forEach(([k, label, fmt]) => {
      const move = dir => {
        const next = Object.assign({}, hsb);
        next[k] = k === 'h' ? (hsb.h + dir * HSB_STEP.h + 360) % 360 : Math.max(0, Math.min(HSB_MAX[k], hsb[k] + dir * HSB_STEP[k]));
        const hex = fromHsb(next);
        editing = { role: editRole, hex, hsb: next };
        setCustomColor(editRole, hex);
        build();
      };
      rows.push({ label, value: fmt(hsb[k]), preview: 'theme', run: () => move(1), adjust: move, slider: { pos: hsb[k] / HSB_MAX[k], track: tracks[k] } });
    });
    const presets = Object.keys(THEMES);
    const moveCopy = dir => { copyFrom = presets[(presets.indexOf(copyFrom) + dir + presets.length) % presets.length]; build(); };
    rows.push({ label: 'Start from', value: THEMES[copyFrom].name, preview: 'theme', action: 'OK picks one to copy', adjust: moveCopy,
      swatches: ['bg', 'surface', 'text', 'accent'].map(r => ({ hex: THEMES[copyFrom][r] })),
      run: () => pickValue('Start from', copyFrom, presets.map(p => [p, THEMES[p].name]), v => { copyFrom = v; copyIntoCustom(v); }) });
    return rows;
  }

  // A regular expression matched (ignoring case) against chapter names. Typed
  // with the on-screen keyboard; empty goes back to the default.
  function patternRow(label, key) {
    const edit = async (title = label) => {
      const text = await showPrompt({ title, value: pref(key), placeholder: 'Empty: the default pattern' });
      if (text === null) return;
      if (text) {
        try { new RegExp(text, 'i'); } catch (e) { edit('Not a valid pattern, try again'); return; }
      }
      setPref(key, text || undefined);
      build();
    };
    const v = pref(key);
    return { label, value: v.length > 34 ? v.slice(0, 33) + '…' : v, chevron: true, run: () => edit() };
  }

  // Playback → Subtitles: the same look as the player's Options (saved as indexes).
  function subRow(label, key, names) {
    const step = dir => {
      const st = loadSubStyle();
      st[key] = (st[key] + dir + names.length) % names.length;
      saveSubStyle(st);
      build();
    };
    return { label, value: names[loadSubStyle()[key] % names.length], run: () => pickValue(label, loadSubStyle()[key] % names.length, names.map((n, i) => [i, n]), v => {
      const st = loadSubStyle(); st[key] = v; saveSubStyle(st); build();
    }), adjust: step };
  }

  // Every font, each name drawn in its own face.
  function pickSubFont() {
    const now = loadSubStyle().font;
    showMenu({
      title: 'Subtitle font', subtitle: 'Each name is shown in its font',
      items: SUB_FONTS.map((f, i) => ({
        label: f[0], font: f[1], on: i === now,
        run: () => { const st = loadSubStyle(); st.font = i; saveSubStyle(st); build(); },
      })),
    });
  }

  // Steps a pref through the keys of a { value: label } map, wrapping around.
  function cycle(key, map, dir) {
    const keys = Object.keys(map);
    const i = Math.max(0, keys.indexOf(String(pref(key))));
    setPref(key, keys[(i + dir + keys.length) % keys.length]);
    build();
  }
  function moveOriginalTitle(dir) {
    const keys = Object.keys(ORIGINAL_TITLES);
    setPref('originalTitle', keys[(keys.indexOf(originalTitleMode()) + dir + keys.length) % keys.length]);
    build();
  }
  // The rule for every setting with several values: ◀▶ steps through them,
  // OK opens this list with the current one ticked (or alternates directly when
  // there are only two options). options: [value, label] pairs; set(value) stores the pick.
  function pickValue(title, current, options, set) {
    if (options.length === 2) {
      const next = String(options[0][0]) === String(current) ? options[1][0] : options[0][0];
      set(next);
      build();
      return;
    }
    showMenu({ title, items: options.map(([v, label]) => ({
      label, on: String(v) === String(current), run: () => { set(v); build(); },
    })) });
  }
  function optionsOf(map) { return Object.keys(map).map(k => [k, map[k]]); }
  // ◀▶ step through the values; OK opens the list of them.
  function cycleRow(label, key, map) {
    const keys = Object.keys(map);
    return { label, value: map[pref(key)] || map[keys[0]], preview: key, run: () => pickFrom(label, key, map), adjust: dir => cycle(key, map, dir) };
  }
  function pickFrom(title, key, map) {
    pickValue(title, pref(key), optionsOf(map), v => setPref(key, v));
  }
  const moveSaverScene = dir => cycle('screensaverScene', SAVER_SCENES, dir);
  const moveSaverStyle = dir => cycle('screensaverLogo', SAVER_STYLES, dir);

  function moveDensity(dir) {
    const i = Math.max(0, DENSITY_STEPS.indexOf(pref('libraryDensity')));
    setPref('libraryDensity', DENSITY_STEPS[Math.max(0, Math.min(DENSITY_STEPS.length - 1, i + dir))]);
    build();
  }
  const densityRow = () => ({ label: 'Columns', value: pref('libraryDensity') + ' per row', preview: 'libraryDensity',
    run: () => pickValue('Columns', pref('libraryDensity'), DENSITY_STEPS.map(n => [n, n + ' per row']), v => setPref('libraryDensity', v)),
    adjust: moveDensity });

  // Home's rows for this user: OK shows or hides one, ◀ ▶ move it. Plex's
  // hubs, then the user's playlists and the collections, which OK turns
  // into Home rows (or back).
  let hubList = null;
  let extraList = null;
  // Home → Rows in the home bar: ticks over Home's rows (as Home last showed them).
  function previewRowsLabel() {
    const on = previewChoices().filter(c => c.on).map(c => c.title);
    return on.length ? on.join(', ') : 'None';
  }
  function pickPreviewRows() {
    const choices = previewChoices();
    if (!choices.length) { showMenu({ title: 'Rows in the home bar', subtitle: 'Open Home once first, so J-FLIX knows its rows.', items: [{ icon: icons.check, label: 'OK', run: () => {} }] }); return; }
    const items = choices.map(c => {
      const it = { label: c.title, on: c.on, stay: true, run: () => {
        if (!it.on && items.filter(x => x.on).length >= PREVIEW_MAX) return; // full
        it.on = !it.on;
      } };
      return it;
    });
    showMenu({ title: 'Rows in the home bar', subtitle: 'Up to ' + PREVIEW_MAX + ', in Home\'s order', items, oneLine: true,
      onClose: () => {
        setPref('previewRows', choices.filter((c, i) => items[i].on).map(c => c.id));
        republishPreview();
        if (el.isConnected) build();
      } });
  }

  function currentCarouselSources() {
    const raw = pref('carouselSource');
    const arr = Array.isArray(raw) ? raw : [raw];
    const valid = arr.filter(k => CAROUSEL_SOURCES[k]);
    return valid.length ? valid : ['mixed'];
  }
  function carouselSourceLabel() {
    const on = currentCarouselSources().map(k => CAROUSEL_SOURCES[k]);
    return on.length <= 2 ? on.join(', ') : on.length + ' sources';
  }
  function pickCarouselSources() {
    const keys = Object.keys(CAROUSEL_SOURCES);
    const chosen = new Set(currentCarouselSources());
    const items = keys.map(k => {
      const it = { label: CAROUSEL_SOURCES[k], icon: '', on: chosen.has(k), stay: true, run: () => {
        if (it.on && items.filter(x => x.on).length <= 1) return; // keep at least one
        it.on = !it.on;
      } };
      return it;
    });
    showMenu({ title: 'Carousel shows', subtitle: 'OK toggles  ·  Back to apply', items, oneLine: true,
      onClose: () => {
        const picked = keys.filter((k, i) => items[i].on);
        setPref('carouselSource', picked.length === 1 ? picked[0] : picked);
        if (el.isConnected) build();
      } });
  }

  function rowsLabel() {
    const r = homeRows();
    if (!r.order.length && !r.hidden.length) return 'As Plex orders them';
    return r.hidden.length ? r.hidden.length + ' hidden' : 'Your order';
  }
  async function editRows(focus = 0) {
    if (!hubList) {
      try {
        hubList = (await session.server.hubs()).map(hb => ({ hubIdentifier: hb.hubIdentifier, title: hb.title }));
      } catch (e) {
        error('hubs for row settings failed', e);
        hubList = [];
      }
    }
    if (!extraList) {
      const server = session.server;
      const lists = await server.playlists().catch(() => []);
      extraList = lists.map(p => ({ item: p, note: 'playlist' }));
    }
    const label = x => x.title + '  (' + x.note + ')';
    const rowOf = sh => ({ hubIdentifier: 'shelf:' + sh.ratingKey, title: sh.title, note: sh.kind, shelf: sh });
    const onRows = shelves().filter(sh => sh.onHome).map(rowOf);
    const offRows = extraList.filter(x => !onRows.some(r => r.shelf.ratingKey === String(x.item.ratingKey)))
      .map(x => ({ hubIdentifier: 'shelf:' + x.item.ratingKey, title: x.item.title, note: x.note, item: x.item, off: true }));
    const smart = pref('smartRows') ? smartRowList(session.server) : [];
    const airing = pref('airingRows') ? airingRowList(session.server) : [];
    const early = airing.concat(smart.filter(x => EARLY.indexOf(x.hubIdentifier) >= 0));
    const late = smart.filter(x => EARLY.indexOf(x.hubIdentifier) < 0);
    const list = arrangeHubs(withShelfRows(hubList, onRows.concat(early)).concat(late), { keepHidden: true }).concat(offRows);
    if (typeof focus === 'string') focus = Math.max(0, list.findIndex(x => x.hubIdentifier === focus));
    const ids = list.map(x => x.hubIdentifier);
    let menu = null;
    const move = (i, dir) => {
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      setHomeRows({ order: ids, hidden: homeRows().hidden });
      menu.close();
      editRows(j);
    };
    // The ◀ ▶ marks take the tick's place, so an eye shows what's hidden.
    const items = list.map((x, i) => {
      const isShelf = !!(x.shelf || x.item);
      const shown = isShelf ? !x.off : homeRows().hidden.indexOf(x.hubIdentifier) === -1;
      return {
        icon: shown ? icons.eye : icons.eyeOff,
        label: isShelf ? label(x) : x.title, // the eye says shown or hidden
        stay: true,
        run() {
          // A playlist or collection: on or off as a Home row.
          if (isShelf) {
            setShelfOnHome(x.shelf || x.item, !shown);
            menu.close();
            editRows(x.hubIdentifier); // it moves (among the rows, or to the end): focus follows
            return;
          }
          const r = homeRows();
          r.hidden = shown ? r.hidden.concat([x.hubIdentifier]) : r.hidden.filter(id => id !== x.hubIdentifier);
          if (!r.order.length) r.order = ids.slice();
          setHomeRows(r);
          menu.close();
          editRows(i);
        },
        adjust: dir => move(i, dir),
      };
    }).concat([null, { label: 'Back to Plex\'s order, all shown', run: () => { setHomeRows({ order: [], hidden: [] }); build(); } }]);
    menu = showMenu({ title: 'Rows on Home', subtitle: 'OK shows or hides  ·  ◀ moves up  ·  ▶ moves down', items, focus, onClose: build, oneLine: true });
  }

  let exploreList = null;
  function exploreRowsLabel() {
    const r = exploreRows();
    if (!r.order.length && !r.hidden.length) return 'As Plex orders them';
    return r.hidden.length ? r.hidden.length + ' hidden' : 'Your order';
  }
  async function editExploreRows(focus = 0) {
    if (!exploreList) {
      try {
        exploreList = await exploreHubList();
      } catch (e) {
        error('hubs for explore row settings failed', e);
        exploreList = [];
      }
    }
    const list = arrangeExploreHubs(exploreList, { keepHidden: true });
    if (!list.length) {
      showMenu({ title: 'Rows in Explore', subtitle: 'Couldn\'t load Explore rows.', items: [{ icon: icons.check, label: 'OK', run: () => {} }] });
      return;
    }
    const ids = list.map(x => x.key);
    let menu = null;
    const move = (i, dir) => {
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
      setExploreRows({ order: ids, hidden: exploreRows().hidden });
      menu.close();
      editExploreRows(j);
    };
    const items = list.map((x, i) => {
      const shown = exploreRows().hidden.indexOf(x.key) === -1;
      return {
        icon: shown ? icons.eye : icons.eyeOff,
        label: x.title,
        stay: true,
        run() {
          const r = exploreRows();
          r.hidden = shown ? r.hidden.concat([x.key]) : r.hidden.filter(id => id !== x.key);
          if (!r.order.length) r.order = ids.slice();
          setExploreRows(r);
          menu.close();
          editExploreRows(i);
        },
        adjust: dir => move(i, dir),
      };
    }).concat([null, { label: 'Back to Plex\'s order, all shown', run: () => { setExploreRows({ order: [], hidden: [] }); build(); } }]);
    menu = showMenu({ title: 'Rows in Explore', subtitle: 'OK shows or hides  ·  ◀ moves up  ·  ▶ moves down', items, focus, onClose: build, oneLine: true });
  }

  // Home's top bar for this user: OK shows or hides an entry, ◀ ▶ move it.
  // Home stays first; Settings can't be hidden. Under Pinned, each pinned
  // collection and playlist: ◀ ▶ move it among the pinned ones, OK unpins it.
  function topBarLabel() {
    const t = topBar();
    if (!t.order.length && !t.hidden.length) return 'The usual order';
    return t.hidden.length ? t.hidden.length + ' hidden' : 'Your order';
  }
  // Playback → Audio and subtitles: the preferred language, then each movie
  // and TV library's audio and subtitles in it (player/tracks.js).
  // kind: 'audio' (the preferred language and each library's audio) or
  // 'subtitles' (each library's subtitles).
  function pickRecapLanguage() {
    const now = pref('recapSubLanguage') || '';
    showMenu({
      title: 'Recap subtitle language', subtitle: 'English when a recap hasn\'t it',
      items: [{ label: 'As your subtitles (' + languageName(pref('preferredLanguage')) + ')', on: !now, run: () => { setPref('recapSubLanguage', ''); build(); } }]
        .concat(LANGUAGES.slice().sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => ({ label: name, on: code === now, run: () => { setPref('recapSubLanguage', code); build(); } }))),
    });
  }
  // Your Plex account's audio and subtitle settings (plex.tv): the languages
  // under Account, when subtitles show under Playback → Subtitles.
  // Parental Controls: protect settings with the current code when enabled.
  function parentalRatingsLabel() {
    const list = pref('parentalRatings') || [];
    if (!list.length) return 'None';
    if (list.length <= 4) return list.join(', ');
    return list.slice(0, 3).join(', ') + ' +' + (list.length - 3);
  }

  async function setNewParentalCode(type) {
    const code = await promptParentalCode({ type, title: 'Set new code', subtitle: 'Up to 8 values', masked: false });
    if (!code) return false;
    setPref('parentalType', type);
    setPref('parentalCode', code);
    return true;
  }

  async function toggleParental() {
    if (pref('parentalEnabled')) {
      if (!(await verifyParental({ title: 'Turn off Parental Controls' }))) return;
      setPref('parentalEnabled', false);
      setPref('parentalCode', '');
      build();
      return;
    }
    if (!pref('parentalCode')) {
      showMenu({
        title: 'Choose code type',
        items: Object.keys(PARENTAL_TYPES).map(k => ({
          label: PARENTAL_TYPES[k],
          className: 'menu-plain',
          run: async () => {
            if (!(await setNewParentalCode(k))) return;
            setPref('parentalEnabled', true);
            build();
          },
        })),
      });
      return;
    }
    setPref('parentalEnabled', true);
    build();
  }

  async function changeParentalCode() {
    if (pref('parentalCode') && !(await verifyParental({ title: 'Enter current code' }))) return;
    showMenu({
      title: 'Choose code type',
      items: Object.keys(PARENTAL_TYPES).map(k => ({
        label: PARENTAL_TYPES[k],
        className: 'menu-plain',
        run: async () => {
          if (await setNewParentalCode(k)) build();
        },
      })),
    });
  }

  async function pickParentalRatings() {
    if (pref('parentalEnabled') && !(await verifyParental({ title: 'Edit locked ratings' }))) return;
    const locked = new Set(pref('parentalRatings') || []);
    const items = PARENTAL_RATINGS.map(r => {
      const it = {
        label: r,
        className: 'menu-plain',
        on: locked.has(r),
        stay: true,
        run() {
          if (locked.has(r)) locked.delete(r); else locked.add(r);
          it.on = locked.has(r);
          setPref('parentalRatings', PARENTAL_RATINGS.filter(x => locked.has(x)));
        },
      };
      return it;
    });
    showMenu({ title: 'Locked ratings', subtitle: 'OK toggles a rating · Back saves', items, onClose: build });
  }

  function parentalRows() {
    const on = pref('parentalEnabled');
    const toggle = tip({ label: 'Parental controls', value: on ? 'On' : 'Off', toggle: true, run: toggleParental },
      'Ask for a code before playing titles with any of the locked ratings below.');
    if (!on) return [toggle];
    const hasCode = !!pref('parentalCode');
    return [
      toggle,
      tip({ label: hasCode ? 'Change code' : 'Set code', value: PARENTAL_TYPES[pref('parentalType')] || PARENTAL_TYPES.pin, chevron: true, run: changeParentalCode },
        'Choose the code required to unlock restricted titles and change these settings.'),
      tip({ label: 'Locked ratings', value: parentalRatingsLabel(), chevron: true, run: pickParentalRatings },
        'Content ratings that require the code before playback starts.'),
    ];
  }

  let tracks = null; // the account's profile, once read
  let tracksFailed = false;
  let tracksLoading = null;
  // which: 'audio' (Playback → Audio: audio language) or 'subtitles'
  // (Playback → Subtitles: subtitle language, when they show, SDH, forced).
  function trackRows(which) {
    const audio = which === 'audio';
    if (!tracks) {
      if (!tracksFailed && !tracksLoading) tracksLoading = trackSettings().then(p => { tracks = p; if (el.isConnected) build(); }, e => { error('account subtitle settings failed', e); tracksFailed = true; if (el.isConnected) build(); });
      return [{ label: audio ? 'Audio language' : 'Subtitle language', value: tracksFailed ? 'Plex didn\u2019t answer' : 'Looking\u2026', run: () => {} }];
    }
    const ACCOUNT = ' Your Plex account\u2019s setting: all Plex apps use it.';
    const change = (field, value) => {
      const was = tracks[field];
      tracks[field] = value;
      build();
      setTrackSetting(field, value).catch(() => { tracks[field] = was; if (el.isConnected) build(); });
    };
    const step = (field, map) => dir => {
      const keys = Object.keys(map).map(Number);
      change(field, keys[(Math.max(0, keys.indexOf(Number(tracks[field]))) + dir + keys.length) % keys.length]);
    };
    const pickTag = (field, title) => {
      const now = tracks[field] || '';
      showMenu({ title, oneLine: true, items: languageList(now).map(l => ({ label: l.name, on: l.tag === now, run: () => change(field, l.tag) })) });
    };
    // ◀▶ steps through the languages in the same (name) order as the list.
    const cycleTag = (field, dir) => {
      const now = tracks[field] || '';
      const list = languageList(now);
      const i = list.findIndex(l => l.tag === now);
      change(field, list[((i < 0 ? 0 : i) + dir + list.length) % list.length].tag);
    };
    const modeRow = (label, field, map, help, fallback = 0) => {
      const cur = tracks[field] != null ? tracks[field] : fallback;
      return tip({ label, value: map[cur] || map[fallback],
        run: () => pickValue(label, cur, optionsOf(map), v => change(field, Number(v))), adjust: step(field, map) }, help + ACCOUNT);
    };
    if (audio) {
      return [
        tip({ label: 'Audio language', value: tagName(tracks.defaultAudioLanguage), run: () => pickTag('defaultAudioLanguage', 'Audio language'), adjust: dir => cycleTag('defaultAudioLanguage', dir) },
          'Titles start with audio in this language when they have it.' + ACCOUNT),
      ];
    }
    return [
      tip({ label: 'Subtitle language', value: tagName(tracks.defaultSubtitleLanguage), run: () => pickTag('defaultSubtitleLanguage', 'Subtitle language'), adjust: dir => cycleTag('defaultSubtitleLanguage', dir) },
        'The language subtitles are picked in.' + ACCOUNT),
      modeRow('Subtitles', 'autoSelectSubtitle', SUBTITLE_MODES, 'When titles start with subtitles on, in your subtitle language.', 1),
      modeRow('SDH subtitles', 'defaultSubtitleAccessibility', SDH_MODES, 'Subtitles for the deaf and hard of hearing, with sounds like [door slams].'),
      modeRow('Forced subtitles', 'defaultSubtitleForced', FORCED_MODES, 'Short subtitles only for signs and lines in another language.'),
    ];
  }

  let barSections = null;
  async function editTopBar(focus = 0) {
    if (!barSections) barSections = await session.server.sections().catch(() => []);
    const primary = arrangeNav(barSections.map(s => ({ navId: 'section:' + s.key, title: s.title, group: 'primary' })), { keepHidden: true });
    const secondary = arrangeNav(
      [{ navId: 'shelves', title: 'Pinned', group: 'secondary' }]
        .concat(NAV_ICONS.map(([id, title]) => ({ navId: id, title: title + (id === 'playlists' ? '  (when there are any)' : ''), group: 'secondary' }))),
      { keepHidden: true }
    );
    const primaryIds = primary.map(e => e.navId);
    const secondaryIds = secondary.map(e => e.navId);
    const allIds = () => primaryIds.concat(secondaryIds);
    let menu = null;
    // Menu rows: primary (libraries) first, then a separator, then secondary
    // (Pinned + icons), each reordered within its own group.
    const rows = [];
    primary.forEach((e, i) => rows.push({ entry: e, i, group: 'primary' }));
    if (primary.length && secondary.length) rows.push({ sep: true });
    secondary.forEach((e, i) => {
      rows.push({ entry: e, i, group: 'secondary' });
      if (e.navId === 'shelves') barShelves().forEach(sh => rows.push({ shelf: sh }));
    });
    const focusIndexOf = (group, idx) => {
      let fi = 0;
      for (const r of rows) {
        if (r.sep) continue;
        if (r.entry && r.group === group && r.i === idx) return fi;
        fi++;
      }
      return 0;
    };
    const reopen = row => { menu.close(); editTopBar(row); };
    let selectable = 0;
    const items = rows.map(r => {
      if (r.sep) return null;
      const ri = selectable++;
      if (r.shelf) {
        const sh = r.shelf;
        return {
          icon: sh.kind === 'playlist' ? icons.list : icons.collection,
          label: sh.title,
          className: 'menu-nested',
          run() { unpinShelf(sh.ratingKey); reopen(Math.max(0, ri - 1)); },
          adjust: dir => { if (moveShelf(sh.ratingKey, dir)) reopen(ri + dir); },
        };
      }
      const e = r.entry, i = r.i, groupIds = r.group === 'primary' ? primaryIds : secondaryIds;
      const fixed = !!UNHIDEABLE[e.navId];
      const shown = fixed || topBar().hidden.indexOf(e.navId) === -1;
      return {
        icon: shown ? icons.eye : icons.eyeOff,
        label: e.title + (fixed ? '  (always shown)' : ''),
        stay: true,
        run() {
          if (fixed) return;
          const t = topBar();
          t.hidden = shown ? t.hidden.concat([e.navId]) : t.hidden.filter(id => id !== e.navId);
          if (!t.order.length) t.order = allIds();
          setTopBar(t);
          reopen(ri);
        },
        adjust: dir => {
          const j = i + dir;
          if (j < 0 || j >= groupIds.length) return;
          const tmp = groupIds[i]; groupIds[i] = groupIds[j]; groupIds[j] = tmp;
          setTopBar({ order: allIds(), hidden: topBar().hidden });
          reopen(focusIndexOf(r.group, j));
        },
      };
    }).concat([null, { label: 'Back to the usual order, all shown', run: () => { setTopBar({ order: [], hidden: [] }); build(); } }]);
    menu = showMenu({ title: 'Top bar', subtitle: 'OK shows, hides or unpins  ·  ◀ ▶ move within Libraries or Shortcuts', items, focus, onClose: build, oneLine: true });
  }

  function ratingsLabel(scope = 'detail') {
    const { order, hidden } = ratingConfig(scope);
    const shown = order.filter(k => !hidden.includes(k));
    if (!shown.length) return 'All hidden';
    if (!hidden.length) return 'All shown';
    return shown.map(k => RATING_SOURCES[k]).join(', ');
  }

  function editRatings(focus = 0, scope = 'detail') {
    const { order, hidden } = ratingConfig(scope);
    const ids = order.slice();
    let menu;
    const reopen = row => { menu.close(); editRatings(row, scope); };
    const save = (nextOrder, nextHidden) => {
      if (scope === 'home') {
        setPref('homeRatingOrder', nextOrder);
        setPref('homeRatingHidden', nextHidden);
      } else {
        setPref('ratingOrder', nextOrder);
        setPref('ratingHidden', nextHidden);
        setPref('showOscars', !nextHidden.includes('oscars'));
      }
    };
    const items = ids.map((id, i) => {
      const isHidden = hidden.includes(id);
      return {
        icon: isHidden ? icons.eyeOff : icons.eye,
        label: RATING_SOURCES[id],
        stay: true,
        run: () => {
          const next = isHidden ? hidden.filter(k => k !== id) : hidden.concat([id]);
          save(ids, next);
          reopen(i);
        },
        adjust: dir => {
          const j = i + dir;
          if (j < 0 || j >= ids.length) return;
          const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
          save(ids, hidden);
          reopen(j);
        },
      };
    }).concat([null, { label: 'Back to the usual order, all shown', run: () => { save(['rt', 'imdb', 'tmdb', 'oscars'], []); build(); } }]);
    menu = showMenu({ title: 'Ratings and Awards', subtitle: 'OK shows or hides  ·  ◀ ▶ move up or down', items, focus, onClose: build, oneLine: true });
  }

  function smartRowsHidden() {
    const ids = Object.keys(SMART_KINDS);
    if (!pref('smartRows')) return ids;
    return (pref('smartRowsHidden') || []).filter(k => SMART_KINDS[k]);
  }
  function smartRowsLabel() {
    const ids = Object.keys(SMART_KINDS);
    const hidden = smartRowsHidden();
    const shown = ids.filter(k => !hidden.includes(k)).map(k => SMART_KINDS[k]);
    if (pref('airingAired')) shown.push('Recently aired');
    if (pref('airingSoon')) shown.push('Airing soon');
    if (!shown.length) return 'All hidden';
    if (shown.length === ids.length + 2) return 'All shown';
    return shown.join(', ');
  }
  function editSmartRows(focus = 0) {
    const ids = Object.keys(SMART_KINDS);
    const hidden = smartRowsHidden();
    let menu;
    const reopen = row => { menu.close(); editSmartRows(row); };
    const save = nextHidden => {
      setPref('smartRowsHidden', nextHidden);
      setPref('smartRows', nextHidden.length < ids.length);
    };
    const toggleAiring = (key, row) => {
      setPref(key, !pref(key));
      setPref('airingRows', pref('airingAired') || pref('airingSoon'));
      reopen(row);
    };
    const items = ids.map((id, i) => {
      const isHidden = hidden.includes(id);
      return {
        icon: isHidden ? icons.eyeOff : icons.eye,
        label: SMART_KINDS[id],
        stay: true,
        run: () => {
          const next = isHidden ? hidden.filter(k => k !== id) : hidden.concat([id]);
          save(next);
          reopen(i);
        },
      };
    }).concat([
      { icon: pref('airingAired') ? icons.eye : icons.eyeOff, label: 'Recently aired', stay: true, run: () => toggleAiring('airingAired', ids.length) },
      { icon: pref('airingSoon') ? icons.eye : icons.eyeOff, label: 'Airing soon', stay: true, run: () => toggleAiring('airingSoon', ids.length + 1) },
      null,
      { label: 'Show all', run: () => { save([]); setPref('airingAired', true); setPref('airingSoon', true); setPref('airingRows', true); build(); } },
    ]);
    menu = showMenu({ title: 'Additional Rows', subtitle: 'OK shows or hides', items, focus, onClose: build, oneLine: true });
  }

  const LIB_TYPES = { movie: 'Movies', show: 'TV Shows', photo: 'Photos', artist: 'Music' };
  let allServerLibs = null;
  function librariesLabel() {
    const hidden = pref('libraryHidden');
    if (hidden == null) return 'Movies & TV Shows';
    if (!allServerLibs) return hidden.length ? 'Custom' : 'All shown';
    const shown = allServerLibs.filter(s => !hidden.includes(String(s.key)));
    if (!shown.length) return 'All hidden';
    if (shown.length === allServerLibs.length) return 'All shown';
    return shown.map(s => s.title).join(', ');
  }
  async function editLibraries(focus = 0) {
    if (!session.server) return;
    if (!allServerLibs) allServerLibs = await session.server.allSections().catch(() => []);
    if (!allServerLibs.length) {
      showMenu({ title: 'Libraries', subtitle: 'No libraries found on this server.', items: [{ icon: icons.check, label: 'OK', run: () => {} }] });
      return;
    }
    const order = (pref('libraryOrder') || []).slice();
    const hiddenPref = pref('libraryHidden');
    const hidden = hiddenPref == null
      ? allServerLibs.filter(s => s.type !== 'movie' && s.type !== 'show').map(s => String(s.key))
      : hiddenPref.slice();
    const rank = k => { const i = order.indexOf(String(k)); return i < 0 ? 1e9 : i; };
    const sorted = allServerLibs.slice().sort((a, b) => rank(a.key) - rank(b.key));
    const keys = sorted.map(s => String(s.key));
    let menu;
    const reopen = row => { menu.close(); editLibraries(row); };
    const save = (nextOrder, nextHidden) => {
      setPref('libraryOrder', nextOrder);
      setPref('libraryHidden', nextHidden);
      barSections = null;
      sectionList = null;
      // Keep the top bar's saved order in sync with the new library order,
      // and bump topBarVersion() so Home's top bar reloads right away.
      const tb = topBar();
      const nonSec = tb.order.filter(id => id.indexOf('section:') !== 0);
      setTopBar({ order: nextOrder.length && nonSec.length ? nextOrder.map(k => 'section:' + k).concat(nonSec) : nonSec, hidden: tb.hidden });
    };
    const items = sorted.map((s, i) => {
      const k = String(s.key);
      const isHidden = hidden.includes(k);
      const kind = LIB_TYPES[s.type] || s.type || '';
      return {
        icon: isHidden ? icons.eyeOff : icons.eye,
        label: s.title + (kind ? '  ·  ' + kind : ''),
        stay: true,
        run: () => {
          const next = isHidden ? hidden.filter(x => x !== k) : hidden.concat([k]);
          save(keys, next);
          reopen(i);
        },
        adjust: dir => {
          const j = i + dir;
          if (j < 0 || j >= keys.length) return;
          const t = keys[i]; keys[i] = keys[j]; keys[j] = t;
          save(keys, hidden);
          reopen(j);
        },
      };
    }).concat([null, { label: 'Reset to Movies & TV Shows', run: () => { save([], null); build(); } }]);
    menu = showMenu({ title: 'Libraries', subtitle: 'OK shows or hides  ·  ◀ ▶ move up or down', items, focus, onClose: build, oneLine: true });
  }

  // Home, or a library to open at launch (Back from it goes to Home).
  let sectionList = null;
  let sectionsAsked = false;
  function startChoices() {
    if (!sectionList && !sectionsAsked && session.server) {
      sectionsAsked = true;
      session.server.sections().then(list => { sectionList = list; if (el.isConnected) build(); }, () => { sectionList = []; });
    }
    return ['home', 'explore']
      .concat((sectionList || []).map(s => ({ key: s.key, title: s.title, type: s.type })))
      .concat(barShelves().map(sh => ({ shelf: sh.ratingKey, title: sh.title })));
  }
  function sameStart(cur, v) {
    if (v === 'home') return !cur || cur === 'home';
    if (v === 'explore') return cur === 'explore';
    if (v && v.shelf) return !!(cur && cur.shelf === v.shelf);
    return !!(cur && v && cur.key === v.key);
  }
  function moveStart(dir) {
    const choices = startChoices();
    const cur = pref('startupSection');
    const i = Math.max(0, choices.findIndex(v => sameStart(cur, v)));
    setPref('startupSection', choices[(i + dir + choices.length) % choices.length]);
    build();
  }
  function startLabel() {
    startChoices();
    const s = pref('startupSection');
    if (!s || s === 'home') return 'Home';
    if (s === 'explore') return 'Explore';
    if (s.shelf) return s.title;
    const found = (sectionList || []).find(x => x.key === s.key);
    return (found || s).title || 'Home';
  }
  async function pickStart() {
    try {
      if (!sectionList) sectionList = await session.server.sections();
    } catch (e) {
      error('sections for startup failed', e);
      sectionList = [];
    }
    const cur = pref('startupSection');
    const set = v => { setPref('startupSection', v); build(); };
    const items = [{ label: 'Home', on: !cur || cur === 'home', run: () => set('home') },
      { label: 'Explore', on: cur === 'explore', run: () => set('explore') }]
      .concat(sectionList.map(s => ({ label: s.title, on: cur && cur.key === s.key, run: () => set({ key: s.key, title: s.title, type: s.type }) })))
      .concat(barShelves().map(sh => ({ label: sh.title + '  (pinned)', on: cur && cur.shelf === sh.ratingKey, run: () => set({ shelf: sh.ratingKey, title: sh.title }) })));
    showMenu({ title: 'Start on', items });
  }

  function shuffleLabel() {
    const shows = shuffleShows();
    if (shows.length) return shows.length === 1 ? shows[0].title : shows.length + ' shows';
    return pref('homeShuffle') === 'all' ? 'All movies' : 'Unwatched movies';
  }

  // Unwatched or all movies, or a mix of shows: OK ticks a show on or off and
  // the menu stays open (shows with the most episodes first).
  let showList = null;
  async function pickShuffle() {
    const cur = pref('homeShuffle');
    const picked = shuffleShows();
    const set = v => { setPref('homeShuffle', v); build(); };
    const items = [
      { label: 'Unwatched movies', on: !picked.length && cur !== 'all', run: () => set('unwatched') },
      { label: 'All movies', on: !picked.length && cur === 'all', run: () => set('all') },
    ];
    try {
      if (!showList) {
        const server = session.server;
        const sections = (await server.sections()).filter(s => s.type === 'show');
        const lists = await Promise.all(sections.map(s => server.get('/library/sections/' + s.key + '/all', { type: 2 }).then(mc => mc.Metadata || [])));
        showList = [].concat.apply([], lists).sort((a, b) => (b.leafCount || 0) - (a.leafCount || 0));
      }
      if (showList.length) items.push(null);
      showList.forEach(s => {
        const it = {
          label: s.title + '  ·  ' + (s.leafCount || 0) + ' episodes', stay: true,
          on: picked.some(p => p.key === s.ratingKey),
          run: () => {
            const now = shuffleShows();
            const next = it.on ? now.filter(p => p.key !== s.ratingKey) : now.concat([{ key: s.ratingKey, title: s.title }]);
            set(next.length ? { shows: next } : 'unwatched');
            it.on = !it.on;
            // Shows replace the movie choices (and none left means unwatched movies).
            [items[0], items[1]].forEach((m, k) => {
              m.on = !next.length && k === 0;
              if (m.labelEl) m.labelEl.parentNode.classList.toggle('on', m.on);
            });
          },
        };
        items.push(it);
      });
    } catch (e) {
      error('shows for shuffle failed', e);
    }
    showMenu({ title: 'Home Shuffle button', subtitle: 'Tick shows to mix their episodes · Back when done', items });
  }

  // OK lists the qualities with a check on the current one (◀▶ still step).
  function pickQuality() {
    showMenu({
      title: 'Streaming quality', subtitle: 'Original plays the file as it is; lower makes Plex convert it',
      items: QUALITIES.map(q => ({ label: qualityLabel(q.id), on: q.id === pref('quality'), run: () => { setPref('quality', q.id); build(); } })),
    });
  }

  function moveQuality(dir) {
    const i = Math.max(0, QUALITIES.findIndex(q => q.id === pref('quality')));
    setPref('quality', QUALITIES[(i + dir + QUALITIES.length) % QUALITIES.length].id);
    build();
  }

  // How often Home and the library grids look for new media while you're on them.
  function refreshRow() {
    const move = dir => {
      const i = Math.max(0, HOME_REFRESH_STEPS.indexOf(pref('homeRefresh')));
      setPref('homeRefresh', HOME_REFRESH_STEPS[(i + dir + HOME_REFRESH_STEPS.length) % HOME_REFRESH_STEPS.length]);
      build();
    };
    const m = pref('homeRefresh');
    const text = m => m ? 'Every ' + (m === 1 ? 'minute' : m + ' minutes') : 'Only when opened';
    return { label: 'Auto-refresh', value: text(m), run: () => pickValue('Auto-refresh', m, HOME_REFRESH_STEPS.map(v => [v, text(v)]), v => setPref('homeRefresh', v)), adjust: move };
  }

  function saverTime(m) {
    if (m < 1) return Math.round(m * 60) + ' seconds';
    return m === 1 ? '1 minute' : m + ' minutes';
  }

  function screensaverRow() {
    const move = dir => {
      const i = Math.max(0, SCREENSAVER_STEPS.indexOf(pref('screensaver')));
      setPref('screensaver', SCREENSAVER_STEPS[(i + dir + SCREENSAVER_STEPS.length) % SCREENSAVER_STEPS.length]);
      build();
    };
    const m = pref('screensaver');
    const text = v => v ? 'After ' + saverTime(v) : 'Off';
    return { label: 'Screensaver Timer', value: text(m), run: () => pickValue('Screensaver Timer', m, SCREENSAVER_STEPS.map(v => [v, text(v)]), v => setPref('screensaver', v)), adjust: move };
  }

  let photoSectionList = null;
  let photoSectionsAsked = false;
  function photoLibLabel() {
    const key = String(pref('screensaverPhotoLibrary') || '');
    if (!key) return 'All photo libraries';
    if (!photoSectionsAsked && session.server) {
      photoSectionsAsked = true;
      session.server.photoSections().then(list => { photoSectionList = list; if (el.isConnected) build(); }, () => { photoSectionList = []; });
    }
    const found = (photoSectionList || []).find(s => String(s.key) === key);
    return found ? found.title : 'All photo libraries';
  }
  async function pickPhotoLib() {
    if (!photoSectionList && session.server) {
      try { photoSectionList = await session.server.photoSections(); }
      catch (e) { error('photo sections for screensaver failed', e); photoSectionList = []; }
    }
    const list = photoSectionList || [];
    const cur = String(pref('screensaverPhotoLibrary') || '');
    const set = v => { setPref('screensaverPhotoLibrary', v); build(); };
    const items = [{ label: 'All photo libraries', on: !cur, run: () => set('') }]
      .concat(list.map(s => ({ label: s.title, on: String(s.key) === cur, run: () => set(String(s.key)) })));
    showMenu({ title: 'Photo library', subtitle: list.length ? '' : 'No photo libraries found on this server.', items });
  }
  function movePhoto(dir) {
    const choices = [''].concat((photoSectionList || []).map(s => String(s.key)));
    const cur = String(pref('screensaverPhotoLibrary') || '');
    const i = Math.max(0, choices.indexOf(cur));
    setPref('screensaverPhotoLibrary', choices[(i + dir + choices.length) % choices.length]);
    build();
  }

  // Up next: how long the countdown runs before the next episode plays, or off.
  // Passout protection: how long autoplay runs with no key press before asking.
  function stillWatchingRow() {
    const move = dir => {
      const i = Math.max(0, STILL_WATCHING_STEPS.indexOf(pref('stillWatching')));
      setPref('stillWatching', STILL_WATCHING_STEPS[(i + dir + STILL_WATCHING_STEPS.length) % STILL_WATCHING_STEPS.length]);
      build();
    };
    const hrs = pref('stillWatching');
    const text = v => v ? 'Ask after ' + v + (v === 1 ? ' hour' : ' hours') : 'Never ask';
    return { label: 'Still watching?', value: text(hrs), run: () => pickValue('Still watching?', hrs, STILL_WATCHING_STEPS.map(v => [v, text(v)]), v => setPref('stillWatching', v)), adjust: move };
  }

  // ...or after a number of episodes autoplayed in a row.
  function stillWatchingEpisodesRow() {
    const steps = STILL_WATCHING_EPISODES;
    const move = dir => {
      const i = Math.max(0, steps.indexOf(pref('stillWatchingEpisodes')));
      setPref('stillWatchingEpisodes', steps[(i + dir + steps.length) % steps.length]);
      build();
    };
    const n = pref('stillWatchingEpisodes');
    const text = v => v ? 'Ask after ' + v + ' episodes' : 'No limit';
    return { label: 'Still watching? by episodes', value: text(n), run: () => pickValue('Still watching? by episodes', n, steps.map(v => [v, text(v)]), v => setPref('stillWatchingEpisodes', v)), adjust: move };
  }

  function trailersRow() {
    const move = dir => { setPref('cinemaTrailers', (pref('cinemaTrailers') + dir + 6) % 6); build(); };
    const n = pref('cinemaTrailers');
    const text = v => v ? v + (v === 1 ? ' trailer' : ' trailers') : 'Off';
    return { label: 'Cinema trailers', value: text(n), run: () => pickValue('Cinema trailers', n, [0, 1, 2, 3, 4, 5].map(v => [v, text(v)]), v => setPref('cinemaTrailers', v)), adjust: move };
  }

  function autoplayRow() {
    const move = dir => {
      const i = Math.max(0, AUTOPLAY_STEPS.indexOf(pref('autoplay')));
      setPref('autoplay', AUTOPLAY_STEPS[(i + dir + AUTOPLAY_STEPS.length) % AUTOPLAY_STEPS.length]);
      build();
    };
    const s = pref('autoplay');
    const text = v => v ? 'After ' + v + ' seconds' : 'Off';
    return { label: 'Autoplay next episode', value: text(s), run: () => pickValue('Autoplay next episode', s, AUTOPLAY_STEPS.map(v => [v, text(v)]), v => setPref('autoplay', v)), adjust: move };
  }

  // Library → Requests (Seerr), with Seerr's API key (the
  // TV can't keep Seerr's sign-in cookie; plex/seerr.js).
  function requestRows() {
    const rows = [{ heading: 'Requests (Seerr)' },
      tip({ label: 'Requests', value: pref('requests') ? 'On' : 'Off', toggle: true, run: () => { setPref('requests', !pref('requests')); seerr.reset(); build(); } },
        'Request movies, shows and missing seasons through Seerr (Overseerr or Jellyseerr). Off keeps the address.')];
    if (!pref('requests')) return rows;
    rows.push(
      tip(textRow('Seerr address', 'seerrUrl', 'http://seerr.home:5055', () => { seerr.reset(); checkSeerr(); }),
        'Where Seerr is, such as http://seerr.home:5055. Each person requests as themselves, signed in with their Plex account.'),
      tip(textRow('Seerr API key', 'seerrApiKey', 'Seerr → Settings → General → API Key', () => { seerr.reset(); checkSeerr(); }, true),
        'From Seerr → Settings → General. The TV can\'t keep Seerr\'s sign-in, so requests go with the key, as the signed-in person. ◀▶ shows or hides it.'),
    );
    if (!seerr.base()) return rows;
    rows.push(
      tip({ label: 'Signed in', value: seerrCheck || 'OK to check', run: checkSeerr }, 'Who Seerr knows you as. OK signs in again.'),
      tip(toggleRow('Requests row on Home', 'seerrHomeRow'), 'What\'s been asked for and isn\'t here yet, with how far it has got.'),
      tip(textRow('Sonarr address', 'sonarrUrl', 'Empty: from Seerr\'s settings', () => { seerr.resetSonarr(); checkSonarr(); }),
        'Single episodes go to Sonarr (Seerr\'s admins only). Empty uses the address Seerr has; set one if the TV can\'t reach that.' + (sonarrCheck ? ' Now: ' + sonarrCheck + '.' : '')),
    );
    if (!seerrCheck) checkSeerr();
    return rows;
  }

  function checkSeerr() {
    seerrCheck = 'Asking Seerr…';
    seerr.reset();
    seerr.signIn().then(() => { const st = seerr.seerrState; seerrCheck = (st.userName || 'Yes') + (st.admin ? ' (admin)' : ''); checkSonarr(); },
      e => { seerrCheck = e.message; }).then(() => { if (el.isConnected) build(); });
  }

  function checkSonarr() {
    seerr.describeSonarr().then(v => { sonarrCheck = v; if (el.isConnected) build(); }, () => {});
  }

  // Typed with the on-screen keyboard; empty clears it. secret (API keys):
  // dots until ◀▶ shows it (hidden again on leaving Settings or on ◀▶).
  const revealed = new Set();
  function textRow(label, key, placeholder, changed, secret = false) {
    const v = String(pref(key) || '');
    const open = revealed.has(key);
    const cut = t => t.length > 34 ? t.slice(0, 33) + '…' : t;
    const shown = !v ? 'Not set' : secret && !open ? '\u2022'.repeat(12) : cut(v);
    const row = { label, value: shown, chevron: !secret, run: async () => {
      const text = await showPrompt({ title: label, value: v, placeholder });
      if (text === null) return;
      setPref(key, text || undefined);
      if (changed) changed();
      build();
    } };
    if (secret && v) row.adjust = () => { if (open) revealed.delete(key); else revealed.add(key); build(); };
    if (secret && open) row.reveal = v; // too long for the row: in full on the left
    return row;
  }

  // Settings → About → Updates: what the last look found; OK looks now.
  let updateState = '';
  function updateLabel() {
    if (updateState) return updateState;
    const known = knownRelease();
    if (!known) return 'Check now';
    return isNewer(known.version, VERSION) ? known.version + ' is out' : 'Up to date';
  }
  async function checkUpdate() {
    updateState = 'Checking…';
    build();
    try {
      const info = await newerRelease(true);
      updateState = '';
      if (el.isConnected) build();
      if (info && el.isConnected) showUpdate(info);
    } catch (e) {
      updateState = 'Couldn\'t reach GitHub';
      if (el.isConnected) build();
    }
  }

  // Account → Servers: primary server picker at the top, then every server on
  // this account (yours and friends') with avatars and live connectivity lights.
  let serverList = null;
  let sharedAsked = false;
  let serverUsers = cachedKnownUsers();
  const serverProbes = {};

  function serverAvatar(r) {
    if (r.owned) {
      const name = (session.user && session.user.title) || 'You';
      return { initial: name.charAt(0).toUpperCase(), thumb: (session.user && session.user.thumb) || '' };
    }
    const src = (r.sourceTitle || '').toLowerCase();
    const match = serverUsers.find(u =>
      u.thumb && (
        (u.servers && u.servers.indexOf(r.clientIdentifier) !== -1) ||
        (r.ownerId != null && u.id && String(u.id) === String(r.ownerId)) ||
        (src && [u.username, u.title, u.friendlyName, u.email].some(v => (v || '').toLowerCase() === src))
      )
    );
    return { initial: (r.sourceTitle || r.name || 'F').charAt(0).toUpperCase(), thumb: match ? match.thumb : '' };
  }

  function setServerDot(id, status) {
    serverProbes[id] = status;
    if (!el.isConnected || level !== 'servers') return;
    const it = items.find(x => x.serverId === id);
    if (it) {
      it.status = status;
      if (it.dotEl) it.dotEl.className = 'picker-dot ' + status;
    }
  }

  function refreshServerAvatars() {
    if (!el.isConnected || level !== 'servers' || !serverList) return;
    items.forEach(it => {
      if (!it.serverId || !it.avatarEl) return;
      const r = serverList.find(s => s.clientIdentifier === it.serverId);
      if (!r) return;
      const av = serverAvatar(r);
      if (!av.thumb || it.avatarEl._thumb === av.thumb) return;
      it.avatarEl._thumb = av.thumb;
      const prev = it.avatarEl.querySelector('img');
      if (prev) prev.remove();
      const img = h('img', '', it.avatarEl);
      img.alt = '';
      img.onerror = () => { img.remove(); it.avatarEl._thumb = ''; };
      img.src = cachedAvatar(av.thumb);
      cacheAvatar(av.thumb);
    });
  }

  function serverRows() {
    if (!sharedAsked) {
      sharedAsked = true;
      const tok = homeToken();
      if (tok) knownUsers(tok).then(users => {
        if (users && users.length) { serverUsers = users; refreshServerAvatars(); }
      }, () => {});
      Promise.all([
        getServers(session.token).catch(() => []),
        listShared().catch(() => []),
      ]).then(([all, shared]) => {
        const seen = new Set(all.map(r => r.clientIdentifier));
        const merged = all.concat(shared.filter(r => !seen.has(r.clientIdentifier)));
        const primId = session.server && session.server.id;
        merged.sort((a, b) => {
          const pa = a.clientIdentifier === primId ? 0 : a.owned ? 1 : 2;
          const pb = b.clientIdentifier === primId ? 0 : b.owned ? 1 : 2;
          return pa - pb;
        });
        serverList = merged;
        merged.forEach(r => {
          const id = r.clientIdentifier;
          if (!serverProbes[id]) serverProbes[id] = 'checking';
          probeServer(r).then(res => setServerDot(id, res.status), () => setServerDot(id, 'offline'));
        });
        if (el.isConnected && level === 'servers') build();
      });
    }
    const rows = [
      tip({ label: 'Primary server', value: session.server ? session.server.name : '—', chevron: isAdmin(), run: isAdmin() ? switchServer : () => {} },
        isAdmin() ? 'The main Plex server J-FLIX uses. OK picks another.' : 'The main Plex server J-FLIX uses.'),
      tip(cycleRow('Other servers\u2019 libraries', 'sharedLibsInBar', { dropdown: 'In library menus', more: 'In More only' }),
        'Show other servers\u2019 libraries in the Movies and TV dropdowns, or only under More.'),
      tip({ label: 'Other servers\u2019 media on Home', value: pref('sharedOnHome') ? 'Enabled' : 'Disabled', toggle: true,
        run: () => { setPref('sharedOnHome', !pref('sharedOnHome')); build(); } },
        'Show other servers\u2019 Continue Watching and New from friends rows on Home.'),
    ];
    if (!serverList) return rows.concat([{ label: 'Server list', value: 'Looking…', run: () => {} }]);
    if (!serverList.length) return rows;
    return rows.concat([{ heading: 'Server list' }], serverList.map(r => {
      const id = r.clientIdentifier;
      const isPrimary = session.server && id === session.server.id;
      const owner = r.sourceTitle || '';
      const status = serverProbes[id] || 'checking';
      const avatar = serverAvatar(r);
      if (isPrimary) {
        return tip({
          serverId: id,
          label: r.name + (owner ? ' · ' + owner : r.owned ? ' · You' : ''),
          value: 'Primary',
          avatar,
          status,
          chevron: isAdmin(),
          run: isAdmin() ? switchServer : () => {},
        }, isAdmin() ? 'Your current primary server. OK picks another.' : 'Your current primary server.');
      }
      const reached = session.shared.some(sv => sv.id === id);
      const value = !sharedOn(id) ? 'Disabled' : reached ? 'Enabled' : 'Enabled · unreachable';
      return tip({
        serverId: id,
        label: r.name + (owner ? ' · ' + owner : r.owned ? ' · You' : ''),
        value,
        avatar,
        status,
        toggle: true,
        run: () => {
          setSharedOn(id, !sharedOn(id));
          const it = items.find(x => x.serverId === id);
          const updateVal = () => {
            if (!el.isConnected || level !== 'servers' || !it) return;
            const on = sharedOn(id);
            const ok = session.shared.some(sv => sv.id === id);
            it.value = !on ? 'Disabled' : ok ? 'Enabled' : 'Enabled · unreachable';
            const txt = it.el && it.el.querySelector('.setting-text');
            if (txt) txt.textContent = it.value;
          };
          updateVal();
          connectShared().then(updateVal);
        },
      }, 'Use ' + (owner ? owner + '\u2019s' : 'this') + ' server beside your primary server in Search, Explore, More, '
        + 'and as extra versions on title pages.');
    }));
  }

  // Library → Library check (plex/librarycheck.js): run it, then each kind of
  // gap with how many titles have it; OK lists them.
  function openCheck() {
    checkFrom = { level, index };
    checkWasRunning = !!(checkState() && checkState().running);
    fixWasRunning = anyFixRunning(checkState());
    watchCheck(onCheck);
    session.server.allSections().then(list => {
      checkLibs = list.filter(s => CHECK_TYPES[s.type]);
      if (el.isConnected && level === 'check') build();
    }, e => error('libraries not listed', e));
    level = 'check';
    index = 0;
    build();
  }

  let checkWasRunning = false;
  let fixWasRunning = false;
  const anyFixRunning = st => !!(st && st.fixes && Object.keys(st.fixes).some(k => st.fixes[k].running));
  function onCheck() {
    if (!el.isConnected || level !== 'check') return;
    const st = checkState();
    const fixing = anyFixRunning(st);
    if (st.running !== checkWasRunning || fixing !== fixWasRunning) {
      checkWasRunning = st.running;
      fixWasRunning = fixing;
      build();
      return;
    }
    // Counting up: only the words, so the list isn't rebuilt under the focus.
    items.forEach(it => {
      if (!it.count) return;
      it.value = it.count();
      const txt = it.el && it.el.querySelector('.setting-text');
      if (txt) txt.textContent = it.value;
    });
  }

  // The libraries it can go through; null until listed.
  let checkLibs = null;
  const checkSkips = s => pref('checkSkip').indexOf(String(s.key)) !== -1;
  function checkLibsLabel() {
    if (!checkLibs) return '';
    const n = checkLibs.filter(s => !checkSkips(s)).length;
    return n === checkLibs.length ? 'All' : n ? n + ' of ' + checkLibs.length : 'None';
  }
  function pickCheckLibs() {
    if (!checkLibs || !checkLibs.length) return;
    showMenu({ title: 'Libraries to check', oneLine: true, start: 0, focus: 0, onClose: build, items: checkLibs.map(s => {
      const row = { label: s.title, stay: true, on: !checkSkips(s), run: () => {
        row.on = !row.on;
        setPref('checkSkip', pref('checkSkip').filter(k => k !== String(s.key)).concat(row.on ? [] : [String(s.key)]));
      } };
      return row;
    }) });
  }

  function checkRows() {
    const st = checkState();
    const isRunning = !!(st && st.running);
    const titles = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
    const row = (label, count, run, help) => tip({ label, value: count(), count, chevron: true, run }, help);
    const rows = [
      tip({ label: isRunning ? 'Stop checking' : st ? 'Check again' : 'Check now', value: st ? st.text : '', count: () => (checkState() ? checkState().text : ''),
        run: () => { if (checkState() && checkState().running) { stopCheck(); onCheck(); } else startCheck(); } },
        'Goes through the libraries picked below. A big one takes a few minutes; you can leave this page meanwhile.'),
      tip({ label: 'Libraries', value: checkLibsLabel(), chevron: true, run: () => pickCheckLibs() }, 'Which libraries to go through, from the next check on.'),
      tip(toggleRow('Include specials', 'checkSpecials'), 'Count missing specials too, from the next check on.'),
    ];
    if (!st) return rows;
    const none = () => {};
    rows.push({ heading: 'Episodes' }, row('Missing episodes', () => titles(checkState().found.episodes.length, 'show'),
      () => (checkState().found.episodes.length ? openGaps() : none()), 'Shows with episodes that have aired but aren\'t in your library.'));
    rows.push({ heading: 'Titles' });
    const FIX_INFO = {
      poster: ['Auto-fix posters', 'Automatically sets the first poster Plex has for each title missing one.'],
      art: ['Auto-fix backgrounds', 'Automatically sets the first background Plex has for each title missing one.'],
      logo: ['Auto-fix logos', 'Automatically sets the first logo Plex has for each title missing one.'],
    };
    Object.keys(CHECKS).forEach(k => {
      rows.push(row(CHECKS[k], () => titles(checkState().found[k].length, 'title'),
        () => (checkState().found[k].length ? openProblems(k) : none()), CHECK_HELP[k]));
      const info = FIX_INFO[k];
      const fx = st.fixes && st.fixes[k];
      if (info && (st.found[k].length || fx)) {
        const fxCount = () => { const s = checkState(); return (s && s.fixes && s.fixes[k] && s.fixes[k].text) || ''; };
        rows.push(tip({
          label: fx && fx.running ? 'Stop auto-fix' : info[0],
          value: fxCount(),
          count: fxCount,
          run: () => {
            const s = checkState();
            if (s && s.fixes && s.fixes[k] && s.fixes[k].running) { stopAutoFix(); onCheck(); }
            else if (s && s.found[k].length) autoFixArtwork(k);
          },
        }, info[1]));
      }
    });
    return rows;
  }

  const homeTool = { icon: icons.home, label: 'Home', run: () => router.home() };

  function openGaps() {
    router.push(HubScreen({ title: 'Missing episodes', loadAll: async () => checkState().found.episodes.map(f => Object.assign({}, f.show, { gaps: f.gaps })) }, {
      tools: [homeTool],
      menu: item => itemMenu(item),
      select: item => showMenu({
        title: item.title, subtitle: 'Not in your library', oneLine: true,
        items: [{ icon: icons.tv, label: 'Go to show', run: () => openItem(item) }].concat(item.gaps.map(g => ({
          icon: '',
          label: g.episode ? 'S' + (g.season.index || 0) + ' · E' + g.episode.index + '  ' + episodeTitle(g.episode) : (g.season.title || 'Season ' + g.season.index) + '  (all of it)',
          end: g.episode && g.episode.originallyAvailableAt ? releaseDate(g.episode.originallyAvailableAt) : '',
          run: () => openItem(item),
        }))),
      }),
    }));
  }

  // OK or hold OK: the title's menu, where Fix match and the artwork are.
  function openProblems(k) {
    const fix = (item, reload) => itemMenu(item, { onChange: () => recheck(item).then(reload, e => error('recheck failed', e)) });
    const page = HubScreen({ title: CHECKS[k], loadAll: async () => checkState().found[k] }, {
      tools: [homeTool],
      menu: item => fix(item, () => page.reload()),
      select: item => fix(item, () => page.reload()),
    });
    router.push(page);
  }

  function toggleRow(label, key) {
    return { label, value: pref(key) ? 'On' : 'Off', preview: key, toggle: true, run: () => { setPref(key, !pref(key)); build(); } };
  }

  // Section headings aren't stops: ▲▼ skip them.
  function nextRow(i, dir) {
    let j = i + dir;
    while (items[j] && items[j].heading) j += dir;
    return items[j] ? j : i;
  }
  const firstRow = () => nextRow(-1, 1);

  // The left side: the focused category's or section's icon and what it's
  // about (on a setting, its help line); Subtitles, a preview of their look.
  function renderSide() {
    const it = items[index];
    let icon = '';
    let text = '';
    if (level === 'cats') { const c = CATEGORIES[index]; icon = c && c.icon; text = c && c.blurb || ''; }
    else if (level === 'sections') { const sec = sections[index]; icon = sec && sec.icon; text = it && it.lone && it.help || ''; }
    else { const sec = sections[secIndex]; icon = sec && sec.icon; text = it && it.help || ''; }
    const showPreview = level === 'rows' && sections[secIndex] && sections[secIndex].name === 'Subtitles';
    const inSetting = level === 'rows' || (level === 'sections' && it && it.lone);
    const liveKey = !showPreview && inSetting && it && it.preview && hasSettingPreview(it.preview) ? it.preview : '';
    const qr = level === 'rows' && it && it.qr;
    preview.style.display = showPreview ? '' : 'none';
    sideIcon.style.display = showPreview || liveKey || qr ? 'none' : '';
    sideQr.style.display = qr ? '' : 'none';
    if (liveKey) livePreview.update(liveKey);
    else livePreview.hide();
    syncThemePreview(!!(it && it.themePreview));
    if (qr && sideQr._url !== qr) {
      sideQr._url = qr;
      const code = qrcode(0, 'M');
      code.addData(qr);
      code.make();
      sideQr.innerHTML = code.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    }
    if (!showPreview && !liveKey && sideIcon._icon !== icon) { sideIcon._icon = icon; sideIcon.innerHTML = icon || ''; }
    if (showPreview) showSubPreview();
    if (it && it.reveal && level === 'rows') text += '\n\n' + it.reveal;
    setText(sideText, text);
    foot.style.display = level === 'cats' ? '' : 'none';
  }

  // The subtitle look on a backdrop, as the player draws it, at a third of
  // the screen's size.
  function showSubPreview() {
    const st = loadSubStyle();
    previewSubs.style.fontSize = SUB_SIZES[st.size][1] + 'px';
    previewSubs.style.color = SUB_COLOURS[st.colour][1];
    const pos = SUB_POSITIONS[st.position][1];
    toggleClass(previewSubs, 'subs-top', !pos);
    previewSubs.style.setProperty('--sub-bottom', (pos || 90) + 'px');
    previewSubs.style.fontFamily = SUB_FONTS[st.font][1];
    previewSubs.style.fontWeight = SUB_WEIGHTS[st.weight][1];
    SUB_BACK_CLASS.forEach((c, i) => { if (c) toggleClass(previewSubs, c, i === st.back); });
    previewBackdrop().then(url => { if (url && previewImg.getAttribute('src') !== url) previewImg.src = url; });
  }

  // The list keeps the focused row a third of the way down once it has
  // scrolled; its top and bottom fade (app.css .settings-clip).
  let scrollY = 0;
  function render() {
    items.forEach((it, i) => { if (it.el) toggleClass(it.el, 'focus', i === index); });
    renderSide();
    const it = items[index];
    if (!it || !it.el) return;
    const room = clip.clientHeight - 20;
    if (index === firstRow()) scrollY = 0;
    else scrollY = Math.max(0, Math.min(it.el.offsetTop - room * 0.36, list.offsetHeight - room + 40));
    setTransform(list, 'translateY(' + (-scrollY) + 'px)');
  }

  // Plex Home users (listed with the token the account signed in with).
  let home = [];
  loadHomeUsers().then(users => { home = users; if (CATEGORIES[catIndex].name === 'Account' && level === 'rows') build(); }, () => {});

  function pickUser() {
    const me = session.user && session.user.uuid;
    showMenu({
      title: 'Switch user', subtitle: 'Each user has their own watch history and Continue Watching',
      items: home.map(u => ({ label: u.title + (u.protected ? '  ·  PIN' : '') + (u.admin ? '  ·  admin' : ''), on: u.uuid === me, run: () => switchUser(u) })),
    });
  }

  async function switchUser(u) {
    let pin;
    if (u.protected) {
      pin = await showPrompt({ title: 'PIN for ' + u.title, placeholder: 'PIN', secret: true });
      if (pin === null) return;
    }
    try {
      await switchToUser(u, pin);
      restart();
    } catch (e) {
      error('switch user failed', e);
      const wrongPin = e.status === 401 || e.status === 403;
      showMenu({ title: wrongPin ? 'Wrong PIN' : 'Couldn\'t switch user', subtitle: wrongPin ? '' : e.message, items: [{ label: 'OK', run: () => {} }] });
    }
  }

  async function switchServer() {
    try {
      const servers = await getServers(session.token);
      if (servers.length === 1) {
        const uri = await connect(servers[0]);
        useServer(servers[0], uri);
        restart();
        return;
      }
      router.push(ServerPicker({ servers, onDone: restart }));
    } catch (e) {
      error('server list failed', e);
    }
  }

  // Cached data on this TV: awards, Home and library rows, avatars, recaps,
  // intro marks and translations. Everything rebuilds automatically.
  const CACHE_GROUPS = [
    { name: 'Awards and ratings', keys: () => ['awardsCache', 'criticCache'] },
    { name: 'Home and library rows', keys: () => ['homeCache', 'homeSharedSections', 'airingRows', 'smartRows'].concat(store.keys('libRows:'), store.keys('hasPlaylists:'), store.keys('collectionSections:')) },
    { name: 'Avatars and users', keys: () => ['avatars', 'knownUsers', 'homeUsers'] },
    { name: 'Recaps, intros and diary', keys: () => ['diaryCatalogue'].concat(store.keys('recap:'), store.keys('introdb:'), store.keys('latin:')) },
  ];
  function fmtBytes(b) {
    if (!b) return 'Empty';
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(b < 10240 ? 1 : 0) + ' KB';
    return (b / (1024 * 1024)).toFixed(1) + ' MB';
  }
  function cacheSummary() {
    let total = 0;
    const parts = [];
    for (const g of CACHE_GROUPS) {
      let bytes = 0;
      for (const k of g.keys()) bytes += store.size(k);
      total += bytes;
      if (bytes) parts.push(g.name + ' (' + fmtBytes(bytes) + ')');
    }
    return {
      total,
      label: fmtBytes(total),
      tip: parts.length
        ? 'Stored on this TV: ' + parts.join(', ') + '. Rebuilds automatically when cleared.'
        : 'Nothing cached yet. Awards, Home and library rows, avatars, recaps and intro marks are stored here.',
    };
  }
  function confirmClearCache() {
    const info = cacheSummary();
    showMenu({ title: 'Clear cache?', subtitle: info.tip,
      start: 0, items: [
        { icon: icons.restart, label: 'Keep cache', run: () => {} },
        { icon: icons.close, label: 'Clear cache (' + info.label + ')', run: () => {
          clearAwardsCache();
          for (const g of CACHE_GROUPS) for (const k of g.keys()) store.set(k, undefined);
          build();
        } },
      ] });
  }

  // Settings back to their defaults: every pref plus the theme, accent, clock,
  // subtitle look and developer overlays. Kept: sign-in and users, shelves,
  // playlists and collections, recent searches, per-file subtitle sync, each
  // library's own view and filters, caches.
  const SETTING_KEYS = ['theme', 'customTheme', 'accent', 'ambient', 'clock', 'subStyle', 'playbackInfo', 'hud'];
  function confirmResetSettings() {
    showMenu({ title: 'Reset all settings?', subtitle: 'Everything in Settings goes back to how it came. You stay signed in; what you pinned, playlists and collections stay. The app restarts.',
      start: 0, items: [
        { icon: icons.restart, label: 'Keep my settings', run: () => {} },
        { icon: icons.close, label: 'Reset all settings', run: () => {
          store.keys('pref:').concat(SETTING_KEYS).forEach(k => store.set(k, undefined));
          location.reload(); // theme and interface size apply as the page loads
        } },
      ] });
  }

  // This user's top bar order and Home rows (hidden and order) back to the
  // usual. Pinned shelves stay pinned; playlist and collection rows go.
  function confirmResetLayout() {
    showMenu({ title: 'Reset menu bar and Home rows?', subtitle: 'For ' + (session.user ? session.user.title : 'this user') + ': the usual order, nothing hidden. What you pinned stays pinned.',
      start: 0, items: [
        { icon: icons.restart, label: 'Keep them', run: () => {} },
        { icon: icons.close, label: 'Reset', run: () => {
          setTopBar({ order: [], hidden: [] });
          setHomeRows({ order: [], hidden: [] });
          shelves().filter(sh => sh.onHome).forEach(sh => setShelfOnHome(sh.ratingKey, false));
          build();
        } },
      ] });
  }

  const RECOMMENDED_SETTINGS = {
    adSkip: 'button',
    airingRows: true,
    badgeStyle: 'box',
    buttonLabels: 'focused',
    carouselMinScore: 6,
    carouselReleased: '',
    carouselSource: ['movies', 'shows', 'theme'],
    castOnPause: true,
    chapterMarkers: 'missing',
    cinemaPreroll: true,
    continueWatching: 'page',
    displayMode: 'fit',
    episodeAction: 'page',
    episodeArt: 'series',
    fileSubStyle: false,
    focusAnimation: true,
    focusStyle: 'pop',
    homeLogo: true,
    homeRefresh: 5,
    introDb: true,
    libraryTabMovies: 'library',
    libraryTabShows: 'library',
    musicArtAccent: 'all',
    musicWaveform: true,
    osdArt: 'logo',
    osdSummary: 'off',
    previewRows: ['home.continue', 'home.movies.recent', 'home.television.recent'],
    previewTiles: 'wide',
    ratingLogos: 'mono',
    recapButton: false,
    requests: false,
    reviews: 'critics',
    rewindSubs: true,
    screensaverLogo: 'backdrops',
    scrollTitles: true,
    sharedLibsInBar: 'more',
    shelvesInBar: 'fit',
    smartRows: true,
    smartRowsHidden: [],
    startupAnimation: true,
    stillWatching: 3,
    stillWatchingEpisodes: 3,
    streamTags: true,
    uiSounds: 'normal',
    uiSoundsMode: 'all',
  };

  function confirmRecommendedSettings() {
    showMenu({ title: 'Apply Recommended Settings?', subtitle: 'Replaces your current preferences with the recommended setup. You stay signed in and your libraries stay as they are.',
      start: 0, items: [
        { icon: icons.restart, label: 'Keep my settings', run: () => {} },
        { icon: icons.check, label: 'Apply Recommended Settings', run: () => {
          Object.keys(RECOMMENDED_SETTINGS).forEach(k => setPref(k, RECOMMENDED_SETTINGS[k]));
          build();
        } },
      ] });
  }

  function confirmSignOut() {
    showMenu({ title: 'Sign out?', subtitle: 'You\'ll sign in again with a code at plex.tv/link.', start: 0, items: [
      { icon: icons.restart, label: 'Stay signed in', run: () => {} },
      { icon: icons.close, label: 'Sign out', run: doSignOut },
    ] });
  }

  function doSignOut() {
    signOut();
    restart();
  }

  function restart() {
    // Rebuild from scratch: app.js decides between login and home.
    window.dispatchEvent(new Event('jflix:restart'));
  }

  build();

  return {
    el,
    name: 'settings',
    onShow() { ambience.restore(); },
    onHide() { livePreview.hide(); syncThemePreview(false); },
    destroy() { livePreview.hide(); syncThemePreview(false); },
    onKey(action) {
      const it = items[index];
      switch (action) {
        case 'up': index = nextRow(index, -1); render(); return true;
        case 'down': index = nextRow(index, 1); render(); return true;
        case 'enter': if (it) it.run(); return true;
        case 'left': case 'right':
          if (inPlace(it)) it.adjust(action === 'left' ? -1 : 1);
          return true;
        case 'back':
          if (level === 'servers') { level = 'rows'; index = 0; build(); return true; }
          if (level === 'check') { level = checkFrom.level; index = checkFrom.index; build(); return true; }
          if (level === 'rows' && !single()) { level = 'sections'; index = secIndex; build(); return true; }
          if (level !== 'cats') { level = 'cats'; index = catIndex; build(); return true; }
          return false;
      }
      return true;
    },
  };
}
