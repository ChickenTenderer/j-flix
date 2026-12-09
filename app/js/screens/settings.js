// Account, server and diagnostics.
import { TABS } from '../ui/libtabs.js';
import { DEV, VERSION } from '../config.js';
import qrcode from '../vendor/qrcode.js';
import { isNewer, newerRelease, knownRelease, showUpdate } from '../ui/update.js';
import { h, toggleClass, setTransform, setText } from '../util/dom.js';
import { pref, setPref, ORIGINAL_TITLES, originalTitleMode, shuffleShows, DENSITY_STEPS, AUDIO_CHANNELS, TEXT_SIZES, SKIP_STEPS, AUTOPLAY_STEPS, HOME_REFRESH_STEPS, SCREENSAVER_STEPS, STILL_WATCHING_STEPS, STILL_WATCHING_EPISODES } from '../util/prefs.js';
import { session, signOut, useServer, signIn } from '../session.js';
import { getServers, connect } from '../plex/auth.js';
import { listShared, sharedOn, setSharedOn, connectShared } from '../plex/shared.js';
import { loadHomeUsers, switchToUser, isAdmin } from '../homeUsers.js';
import { setHud, hudEnabled } from '../ui/hud.js';
import * as router from '../router.js';
import { ServerPicker } from './login.js';
import { error } from '../util/log.js';
import { clockMode } from '../util/format.js';
import { QUALITIES, qualityLabel } from '../util/quality.js';
import * as store from '../util/store.js';
import { accentName, nextAccent, accents, setAccent, accentIndex, THEMES, ROLES, themeId, themeIds, themeName, setTheme, customTheme, setCustomColor, copyIntoCustom, ambientOn, setAmbient, toHsb, fromHsb } from '../ui/theme.js';
import { useAmbience } from '../ui/backdrop.js';
import { republishPreview, previewChoices, PREVIEW_MAX } from '../platform/preview.js';
import { showMenu, showPrompt } from '../ui/menu.js';
import { UI_SIZES } from '../util/screen.js';
import { showScreensaver } from '../ui/screensaver.js';
import { FOCUS_STYLES } from '../ui/focusfx.js';
import { CAROUSEL_SOURCES, MIN_SCORES, RELEASED, hiddenCount, clearHidden } from '../ui/carousel.js';
import { shelves, barShelves, homeRows, setHomeRows, arrangeHubs, withShelfRows, setShelfOnHome, moveShelf, unpinShelf } from '../util/shelves.js';
import * as icons from '../ui/icons.js';
import { SUB_SIZES, SUB_COLOURS, SUB_POSITIONS, SUB_BACKS, SUB_BACK_CLASS, SUB_FONTS, SUB_WEIGHTS, loadSubStyle, saveSubStyle } from '../player/substyle.js';
import { topBar, setTopBar, arrangeNav, NAV_ICONS, UNHIDEABLE } from '../util/topbar.js';
import { smartRowList, EARLY } from '../plex/smartrows.js';
import { airingRowList } from '../plex/airing.js';
import * as seerr from '../plex/seerr.js';
import { LANGUAGES, languageName } from '../player/tracks.js';
import { trackSettings, setTrackSetting, languageList, tagName, SUBTITLE_MODES, SDH_MODES, FORCED_MODES } from '../plex/tracklangs.js';
import { SKY_BANDS, zoneBand } from '../ui/nightsky.js';

const SKIPS = { button: 'Show a button', auto: 'Skip automatically', off: 'Off' };
const DISPLAYS = { fit: 'Fit (whole picture)', stretch: 'Stretch (fill the screen)' };
const CHAPTER_MARKERS = { missing: 'When Plex has none', always: 'Always', off: 'Off' };
const SAVER_STYLES = { logo: 'J-FLIX logo', dvd: 'DVD logo', backdrops: 'Backdrops', posters: 'Posters', photos: 'Photos', pipes: '3D Pipes', starfield: 'Starfield', beziers: 'Bezier curves', scenes: 'Ambient scenes' };
const SAVER_LAYOUTS = { single: 'Single featured', collage: 'Collage' };
// A setting with more values than this: OK opens a list of them to pick from.
const LIST_FROM = 5;
// Night sky: Auto names the band the time zone gives.
const nightSkies = () => Object.assign({ auto: 'Auto (' + SKY_BANDS[zoneBand()].name + ')' },
  ...Object.keys(SKY_BANDS).map(k => ({ [k]: SKY_BANDS[k].name })));
const SAVER_SCENES = { random: 'Random', aurora: 'Northern lights', nebula: 'Nebula', plasma: 'Silk', fireflies: 'Fireflies', lava: 'Lava lamp', waves: 'Wave machine', pool: 'Pool', blackhole: 'Black hole' };
const TEXT_LABELS = { small: 'Small', medium: 'Medium', large: 'Large' };
const CLOCKS = { 24: '24-hour', 12: '12-hour', off: 'Off' };
const VIEWS = { grid: 'Grid', list: 'List' };
const ACTIONS = { play: 'Play', page: 'Open details' };
const UI_SOUNDS = { off: 'Off', quiet: 'Quiet', normal: 'Normal', loud: 'Loud' };
const SPACINGS = { tight: 'Tight', normal: 'Normal', spacious: 'Spacious' };
const EPISODE_ART = { series: 'Show poster', season: 'Season poster', thumb: 'Episode picture (wide rows)' };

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
  const sideText = h('div', 'settings-side-text', side);
  const foot = h('div', 'settings-foot', el); // fixed at the bottom, under the left side
  foot.textContent = 'J-FLIX ' + VERSION + (DEV ? ' (dev)' : '') + ' for Samsung TV  ·  ' + (session.server ? session.server.uri.replace(/X-Plex-Token=.*/, '') : '');
  const clip = h('div', 'settings-clip', el);
  const list = h('div', 'settings-list', clip);

  let level = 'cats'; // 'cats', 'sections' or 'rows'
  let catIndex = 0;
  let secIndex = 0;
  let sections = [];
  let index = 0;
  let items = [];
  let seerrCheck = ''; // Library → Requests: who Seerr knows us as, or why not
  let sonarrCheck = '';

  // Playback, Home, Library, Title pages, Look, Screensaver,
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
      tip({ label: 'Playback info', value: store.get('playbackInfo', false) ? 'On' : 'Off', run: () => { store.set('playbackInfo', !store.get('playbackInfo', false)); build(); } },
        'A box in the player with the file, the stream and what\'s being converted.'),
      tip(toggleRow('Stream tags', 'streamTags'), 'Tags under the title in the player\u2019s controls: the picture and sound playing, and when Plex converts one, what it plays as and what it was.'),
      { heading: 'Audio' },
      tip(cycleRow('Audio channels', 'audioChannels', AUDIO_CHANNELS), 'The most channels sent to the TV. More than this is mixed down by Plex.'),
      { heading: 'Subtitles' },
      ...trackRows('subtitles'),
      sample(subRow('Size', 'size', SUB_SIZES.map(x => x[0])), 'How big subtitles are drawn.'),
      sample(subRow('Colour', 'colour', SUB_COLOURS.map(x => x[0])), 'The colour of the letters.'),
      sample({ label: 'Font', value: SUB_FONTS[loadSubStyle().font][0], run: pickSubFont }, 'OK lists every font.'),
      sample(subRow('Weight', 'weight', SUB_WEIGHTS.map(x => x[0])), 'Thin to bold letters.'),
      tip(subRow('Position', 'position', SUB_POSITIONS.map(x => x[0])), 'How high on the screen subtitles sit.'),
      sample(subRow('Style', 'back', SUB_BACKS), 'An outline, a shadow or a box behind the letters.'),
      tip({ label: 'After rewinding', value: pref('rewindSubs') ? 'Show them until it\'s back where it was' : 'Off',
        run: () => { setPref('rewindSubs', !pref('rewindSubs')); build(); } },
      'With subtitles off, rewinding shows them until the video is back where it was, for “what did they say?”.'),
      { heading: 'Skipping' },
      tip(cycleRow('Skip intro', 'introSkip', SKIPS), 'A Skip button over a show\'s intro, or skip it without asking.'),
      tip(cycleRow('Skip credits', 'credits', SKIPS), 'At the final credits: a button to go on, or go on by itself.'),
      // Plex marks intros and credits but never recaps: those come from IntroDB.
      tip(Object.assign(cycleRow('Skip recaps', 'recapSkip', SKIPS), pref('introDb') || pref('recapSkip') === 'off' ? {} : { value: SKIPS[pref('recapSkip')] + '  ·  needs IntroDB' }),
        pref('introDb') || pref('recapSkip') === 'off' ? '“Previously on…” at the start of an episode. Plex doesn\'t mark these: the times come from IntroDB (below).'
          : '“Previously on…” at the start of an episode. Plex doesn\'t mark these, so this needs Fill in from IntroDB (Intro and credits marks) turned on.'),
      tip(cycleRow('Skip ads (recordings)', 'adSkip', SKIPS), 'Ad breaks Plex marked in TV recordings.'),
      tip(stepRow('Skip back', 'skipBack'), 'How far ◀ on the remote jumps back.'),
      tip(stepRow('Skip forward', 'skipForward'), 'How far ▶ on the remote jumps ahead.'),
      { heading: 'Intro and credits marks' },
      tip(cycleRow('From chapter names', 'chapterMarkers', CHAPTER_MARKERS), 'Find intros, recaps and credits by the file\'s chapter names (Intro, Recap, Credits…) when Plex hasn\'t marked them.'),
      ...(pref('chapterMarkers') === 'off' ? [] : [
        tip(patternRow('Intro chapter pattern', 'introPattern'), 'The chapter names that count as an intro: a regular expression, ignoring case. OK to edit.'),
        tip(patternRow('Recap chapter pattern', 'recapPattern'), 'The chapter names that count as a recap (Recap, Previously on…): a regular expression, ignoring case.'),
        tip(patternRow('Credits chapter pattern', 'creditsPattern'), 'The chapter names that count as credits: a regular expression, ignoring case.'),
      ]),
      tip({ label: 'Fill in from IntroDB', value: pref('introDb') ? 'On (sends the show\'s IMDb id)' : 'Off', run: () => { setPref('introDb', !pref('introDb')); build(); } },
        'Fill in missing intro, recap and credits marks from IntroDB. This sends the show\'s IMDb id there.'),
      { heading: 'Up next' },
      tip(autoplayRow(), 'At the end of an episode, the next one starts after this countdown.'),
      tip(stillWatchingRow(), 'Pause autoplay to ask after this long without a key press.'),
      tip(stillWatchingEpisodesRow(), 'Or ask after this many episodes autoplayed in a row.'),
      tip(trailersRow(), 'Trailers before a movie played from the start, with the server\'s pre-roll video, as Plex\'s Cinema Trailers.'),
      { heading: 'When paused' },
      tip(cycleRow('Summary with the controls', 'osdSummary', { off: 'Off', paused: 'When paused', always: 'Whenever the controls show' }), 'The story under the title in the player\'s controls.'),
      tip(cycleRow('Title art with the controls', 'osdArt', { off: 'Off', poster: 'Poster', logo: 'Logo' }), 'In the player\'s controls: the poster beside the title, or the title\'s logo in place of its name (its name when it has none).'),
      tip(toggleRow('Cast when paused', 'castOnPause'), 'Paused, who\'s starring shows under the title. ▲ from the seek bar picks a face, OK opens their page.'),
    ] },
    { name: 'Home', icon: icons.home, blurb: 'What J-FLIX opens on, the top bar, Home\'s rows and carousel.', rows: () => [
      { heading: 'Start and top bar' },
      tip({ label: 'Start on', value: startLabel(), run: () => pickStart() }, 'What J-FLIX opens at launch: Home, Explore, a library or something pinned. Back from it goes to Home.'),
      tip({ label: 'Top bar', value: topBarLabel(), run: () => editTopBar() }, 'Order the top bar\'s entries and hide the ones you don\'t use.'),
      tip(cycleRow('Pinned', 'shelvesInBar', { fit: 'As many as fit, then a list', list: 'All in one list' }), 'Pinned collections and playlists in the top bar: as many as fit, then a list; or all in one list.'),
      tip({ label: 'Shuffle button plays', value: shuffleLabel(), run: () => pickShuffle() }, 'Unwatched or all movies, or episodes mixed from shows you pick.'),
      tip(toggleRow('J-FLIX logo', 'homeLogo'), 'The J-FLIX wordmark at the start of the top bar.'),
      { heading: 'Rows' },
      tip({ label: 'Rows on Home', value: rowsLabel(), run: () => editRows() }, 'Order Home\'s rows, hide some, or add collections and playlists as rows.'),
      tip({ label: 'J-FLIX rows', value: pref('smartRows') ? 'Top 10 this week, Because you watched, moods, film series' : 'Off',
        run: () => { setPref('smartRows', !pref('smartRows')); build(); } }, 'J-FLIX\'s own rows: Top 10 this week, Because you watched, moods and film series.'),
      tip(toggleRow('Airing rows', 'airingRows'), 'Recently aired and Airing soon: your shows\' episodes from the last two weeks and the next two, from Plex\'s catalogue, with premieres and finales marked. Ones not in your library yet are greyed.'),
      tip(refreshRow(), 'How often Home loads its rows again while it\'s showing.'),
      tip(toggleRow('Trailers on Home', 'homeTrailers'), 'Once the focus rests on a film or show, its trailer plays without sound in place of the backdrop, on Home and Recommended.'),
      { heading: 'Carousel' },
      tip(toggleRow('Featured carousel', 'heroCarousel'), 'Large featured titles at the top of Home.'),
      ...(pref('heroCarousel') ? [tip(cycleRow('Carousel shows', 'carouselSource', CAROUSEL_SOURCES), 'Where the featured titles come from.'),
        tip(cycleRow('Minimum score', 'carouselMinScore', MIN_SCORES),
          'Only titles the audience rated this high (out of 10). Continue Watching is always in.'),
        tip(cycleRow('Released within', 'carouselReleased', RELEASED), 'Only titles released (or episodes aired) this recently. Continue Watching is always in.'),
        tip({ label: 'Not interested', value: hiddenCount() ? hiddenCount() + (hiddenCount() === 1 ? ' title hidden · OK shows it again' : ' titles hidden · OK shows them again') : 'None hidden',
          run: () => { clearHidden(); build(); } }, 'Titles you marked Not interested (hold OK on a carousel slide) stay out of the carousel.')] : []),
      { heading: 'Pressing OK' },
      tip({ label: 'Continue Watching', value: ACTIONS[pref('continueWatching')] || ACTIONS.page,
        run: () => { setPref('continueWatching', pref('continueWatching') === 'play' ? 'page' : 'play'); build(); } },
      'OK on a Continue Watching title: open its page, or play straight away.'),
      tip({ label: 'Episodes', value: ACTIONS[pref('episodeAction')] || ACTIONS.page,
        run: () => { setPref('episodeAction', pref('episodeAction') === 'play' ? 'page' : 'play'); build(); } },
      'OK on an episode in Home\'s rows and season grids: open its page, or play it.'),
      { heading: 'The TV\'s home bar' },
      tip({ label: 'J-FLIX tiles', value: pref('previewTiles') === 'poster' ? 'Posters' : 'Wide',
        run: () => { setPref('previewTiles', pref('previewTiles') === 'poster' ? 'wide' : 'poster'); republishPreview(); build(); } },
      'The tiles above J-FLIX in the TV\'s home bar.'),
      tip({ label: 'Rows in the home bar', value: previewRowsLabel(), run: pickPreviewRows },
        'Which of Home\'s rows show in the TV\'s home bar, up to ' + PREVIEW_MAX + '. Plex\'s rows stay up to date there even with J-FLIX closed.'),
    ] },
    { name: 'Library', icon: icons.books, blurb: 'How libraries open and look, and watched titles.', rows: () => [
      { heading: 'Opening and layout' },
      tip(cycleRow('Movies open on', 'libraryTabMovies', TABS), 'The tab a movie library opens on.'),
      tip(cycleRow('TV shows open on', 'libraryTabShows', TABS), 'The tab a TV library opens on.'),
      tip(cycleRow('View', 'libraryView', VIEWS), 'A library\'s titles as a grid of posters or a list.'),
      tip({ label: 'Columns', value: pref('libraryDensity') + ' per row', run: () => moveDensity(1), adjust: moveDensity }, 'How many posters across a library\'s grid.'),
      tip(cycleRow('Spacing', 'gridSpacing', SPACINGS), 'The space between posters in a grid.'),
      { heading: 'Watched' },
      tip(cycleRow('Hide watched', 'hideWatched', { off: 'Off', home: 'On Home', all: 'Everywhere' }),
        'Leave out what you\'ve seen: on Home\'s rows only, or also in libraries, Recommended, collections and a show\'s episodes.'),
      tip(toggleRow('Watched marks', 'showWatched'), 'A check on posters of what you\'ve seen.'),
      tip(toggleRow('Unwatched counts', 'showUnwatchedCount'), 'How many episodes are left, on a show\'s or season\'s poster.'),
      ...requestRows(),
    ] },
    { name: 'Title pages', icon: icons.page, blurb: 'What a movie\'s or show\'s page shows.', rows: () => [
      { heading: 'Buttons' },
      tip(cycleRow('Button labels', 'buttonLabels', { always: 'Always', focused: 'On the focused button', never: 'Icons only' }), 'Play, Trailer, Watchlist and the rest as icons with their words; as icons, the focused one showing its words; or as icons only.'),
      { heading: 'Ratings and awards' },
      tip(cycleRow('Rating logos', 'ratingLogos', { colour: 'Colour', mono: 'One colour' }), 'Rotten Tomatoes, IMDb and TMDB logos in their colours, or all in one.'),
      tip(toggleRow('Oscars', 'showOscars'), 'A film\'s Oscar wins, or nominations, after its ratings.'),
      tip(toggleRow('Common Sense Media age', 'showAdvisory'), 'The age Common Sense Media recommends, with its one-line verdict.'),
      tip(cycleRow('Ratings & Reviews row', 'reviews', { both: 'Plex users and critics', users: 'Plex users', critics: 'Rotten Tomatoes critics', off: 'Off' }),
        'Reviews on a title\'s page: from Plex users, Rotten Tomatoes critics, both, or none.'),
      { heading: 'Story' },
      tip({ label: 'Original title', value: ORIGINAL_TITLES[originalTitleMode()], run: () => moveOriginalTitle(1), adjust: moveOriginalTitle },
        'A title\'s name in its own language under its title, when the server has one that differs: as written, in Latin letters (千と千尋の神隠し → Sen to Chihiro no Kamikakushi, from Wikipedia or worked out here), or both.'),
      tip(spoilerRow(), 'For episodes you haven\'t watched to the end: hide their story; blur their pictures too; and their titles too (“Episode 3”). Home\'s trailers skip shows you\'re partway through. An episode\'s page can still show its story.'),
      tip(toggleRow('Missing seasons and episodes', 'showMissing'), 'Seasons and episodes that have aired but aren\'t in your library, greyed in their places.'),
      { heading: 'Recaps' },
      tip(toggleRow('Recaps', 'recapButton'), 'YouTube recaps of a season, to pick from up to three. A show\'s menu (hold OK, or ⋯ on its page): Recap… of any season, even one you don\'t have. A season\'s menu: Recap of the season before.'),
      ...(pref('recapButton') ? [tip(textRow('YouTube API key', 'youtubeKey', 'Google Cloud → YouTube Data API v3 → Credentials', null, true),
        'Finding recaps needs a free key: Google Cloud → enable YouTube Data API v3 → Credentials → API key. ◀▶ shows or hides it.'),
        tip(toggleRow('Subtitles', 'recapSubs'), 'YouTube\'s captions on recaps: written ones when the recap has them (CC in the list), else YouTube\'s automatic ones.'),
        tip({ label: 'Subtitle language', value: pref('recapSubLanguage') ? languageName(pref('recapSubLanguage')) : 'As your subtitles (' + languageName(pref('preferredLanguage')) + ')', run: pickRecapLanguage },
          'English when a recap has no captions in this language.')] : []),
      { heading: 'People and sound' },
      tip({ label: 'Cast photos', value: pref('castShape') === 'rounded' ? 'Rounded squares' : 'Circles',
        run: () => { setPref('castShape', pref('castShape') === 'rounded' ? 'round' : 'rounded'); build(); } }, 'The shape of cast and crew photos.'),
      tip(toggleRow('Activity from you and friends', 'showActivity'), 'Who of you and your Plex friends watched a title or put it on their Watchlist.'),
      tip(toggleRow('Theme music', 'themeMusic'), 'A show\'s theme tune plays quietly on its pages.'),
    ] },
    { name: 'Look', icon: icons.palette, blurb: 'Colours, size and text, focus, posters and badges.', rows: () => themeRows().concat([
      { heading: 'Size and text' },
      // Takes a restart to lay everything out again; OK applies the choice.
      tip({ label: 'Interface size', value: UI_SIZES[pendingSize] + (pendingSize !== Number(pref('uiSize')) ? '  ·  OK restarts the app' : ''),
        adjust: dir => { const k = Object.keys(UI_SIZES).map(Number).sort((a, b) => b - a); pendingSize = k[Math.max(0, Math.min(k.length - 1, k.indexOf(pendingSize) + dir))]; build(); },
        run: () => { if (pendingSize !== Number(pref('uiSize'))) { setPref('uiSize', pendingSize); location.reload(); } } },
      'Everything larger for across the room, or smaller up close. ◀▶ picks, OK restarts with it.'),
      tip({ label: 'Text size', value: TEXT_LABELS[pref('textSize')] || 'Medium', run: () => moveTextSize(1), adjust: moveTextSize }, 'The size of summaries and longer text.'),
      tip({ label: 'Clock', value: CLOCKS[clockMode()], run: () => { store.set('clock', { 24: '12', 12: 'off', off: '24' }[clockMode()]); build(); } },
        'The clock in the corner: 24-hour, 12-hour or none.'),
      ...(clockMode() !== 'off' ? [tip(toggleRow('Clock on title pages', 'clockOnDetails'), 'The clock on movie, show and episode pages too.')] : []),
      { heading: 'Focus' },
      tip(cycleRow('Row focus', 'rowFocus', { left: 'Fixed on the left', middle: 'Follows to the middle' }),
        'Where the focused tile sits in a row: fixed on the left while the row slides (as Plex), or moving to the middle.'),
      tip(cycleRow('Focus style', 'focusStyle', FOCUS_STYLES), 'How the focused tile stands out.'),
      tip(toggleRow('Focus animation', 'focusAnimation'), 'The focus glides from tile to tile instead of jumping.'),
      tip(toggleRow('Scroll long titles', 'scrollTitles'), 'A title too long to fit, on the focused poster or at the top of a menu, scrolls round so you can read it all. Off: it ends in “…”.'),
      tip(toggleRow('Border glow', 'focusGlow'), 'A soft glow around the focused tile\'s border.'),
      { heading: 'Posters and badges' },
      tip({ label: 'Poster corners', value: pref('tileCorners') === 'square' ? 'Square' : 'Rounded',
        run: () => { setPref('tileCorners', pref('tileCorners') === 'square' ? 'rounded' : 'square'); build(); } }, 'Rounded or square corners on posters.'),
      tip({ label: 'Badge style', value: pref('badgeStyle') === 'box' ? 'Corner box' : 'Rounded',
        run: () => { setPref('badgeStyle', pref('badgeStyle') === 'box' ? 'pill' : 'box'); build(); } }, 'The look of counts and episode numbers on posters.'),
      tip(cycleRow('Episode artwork', 'episodeArt', EPISODE_ART), 'What an episode shows in rows: its show\'s or season\'s poster, or its own picture (wide rows).'),
      tip(toggleRow('Episode numbers', 'showEpisodeNumber'), 'S1 · E3 on episode posters.'),
      { heading: 'Starting up' },
      tip(toggleRow('Startup animation', 'startupAnimation'), 'The J-FLIX animation when the app opens.'),
      { heading: 'Sound' },
      tip(cycleRow('UI sounds', 'uiSounds', UI_SOUNDS), 'Soft clicks and ticks as you move around the interface.'),
    ]) },
    { name: 'Screensaver', icon: icons.saverTv, blurb: 'J-FLIX\'s own screensaver.', single: true, rows: () => [
      tip(screensaverRow(), 'How long J-FLIX waits without a key press before its screensaver.'),
      tip({ label: 'Style', value: SAVER_STYLES[pref('screensaverLogo')] || 'J-FLIX logo', run: () => pickFrom('Style', 'screensaverLogo', SAVER_STYLES), adjust: moveSaverStyle }, 'What the screensaver shows.'),
      ...(/^(posters|photos)$/.test(pref('screensaverLogo')) ? [tip(cycleRow('Layout', 'screensaverLayout', SAVER_LAYOUTS), 'One featured picture at a time, or a wall of them.')] : []),
      ...(pref('screensaverLogo') === 'photos' ? [tip({ label: 'Photo library', value: photoLibLabel(), run: pickPhotoLib }, 'Which Plex photo library to show, or all of them.')] : []),
      ...(/^(backdrops|posters|photos)$/.test(pref('screensaverLogo')) ? [
        tip(toggleRow('Title and clock', 'screensaverText'), 'The title and the time over the pictures.'),
        tip(toggleRow('Bottom gradient', 'screensaverGradient'), 'A dark fade along the bottom so the title and clock stay easy to read.'),
      ] : []),
      ...(pref('screensaverLogo') === 'scenes' ? [{ label: 'Scene', value: SAVER_SCENES[pref('screensaverScene')] || 'Random', run: () => pickFrom('Scene', 'screensaverScene', SAVER_SCENES), adjust: moveSaverScene }] : []),
      ...(pref('screensaverLogo') === 'scenes' && /^(random|fireflies)$/.test(pref('screensaverScene'))
        ? [tip(cycleRow('Night sky', 'nightSky', nightSkies()), 'The stars over the Fireflies meadow, as they are tonight where you are: by the TV\'s time zone, or a part of the world.')] : []),
      tip({ label: 'Preview', value: 'Any key to exit', run: () => showScreensaver() }, 'See it now.'),
    ] },
    { name: 'Account', icon: icons.person, blurb: 'Server, users, audio and subtitle languages, signing out and resetting.', single: true, rows: () => [
      // A Home user who isn't the admin sees these but can't change them.
      tip({ label: 'Server', value: session.server ? session.server.name : '—', run: isAdmin() ? switchServer : () => {} },
        isAdmin() ? 'The Plex server J-FLIX plays from. OK looks again or picks another.' : 'The Plex server J-FLIX plays from.'),
      // Plex Home: only when the Home has more than one user.
      ...(home.length > 1 ? [
        tip({ label: 'User', value: session.user ? session.user.title : '—', action: 'Switch', run: pickUser },
          'Each Plex Home user has their own watch history, Continue Watching and settings.'),
        ...(isAdmin() ? [tip(toggleRow('Choose user at start', 'pickUserAtStart'), 'Ask “Who\'s watching?” each time J-FLIX opens.')] : []),
      ] : []),
      isAdmin() ? tip({ label: 'Signed in as', value: session.user ? session.user.title : '—', run: confirmSignOut, action: 'Sign out' }, 'OK signs out of Plex on this TV.')
        : tip({ label: 'Signed in as', value: session.user ? session.user.title : '—', run: () => {} }, 'The Plex account J-FLIX uses.'),
      ...(isAdmin() ? [
        tip({ label: 'Delete in the item menu', value: pref('allowDelete') ? 'Movies and episodes, their files too' : 'Off',
          run: () => { setPref('allowDelete', !pref('allowDelete')); build(); } },
        '“Delete…” in the item menu of movies and episodes. It deletes their files from the server too.'),
      ] : []),
      ...trackRows('languages'),
      ...sharedRows(),
      { heading: 'Reset' },
      tip({ label: 'Reset all settings', value: 'Back to the defaults', run: confirmResetSettings }, 'Everything in Settings as it came. You stay signed in.'),
      tip({ label: 'Reset top bar and Home rows', value: 'For ' + (session.user ? session.user.title : 'this user'), run: confirmResetLayout },
        'The usual top bar and Home rows, nothing hidden. What you pinned stays pinned.'),
    ] },
    // Focusing a row with qr shows that link as a code on the left, for a phone to scan.
    { name: 'About', icon: icons.info, blurb: 'The version and the source code.', single: true, rows: () => [
      tip({ label: 'Version', value: VERSION + (DEV ? ' (dev)' : ''), run: () => {} }, 'J-FLIX for Samsung TV.'),
      tip({ label: 'Updates', value: updateLabel(), run: checkUpdate }, 'OK looks on GitHub for a newer J-FLIX and shows what\'s new in it.'),
      tip(toggleRow('Check for updates', 'updateCheck'), 'Look for a newer J-FLIX when it starts, at most twice a day, and say once when there is one.'),
      tip({ label: 'Source code', value: 'github.com/ChickenTenderer/J-FLIX', run: () => {}, qr: 'https://github.com/ChickenTenderer/J-FLIX' },
        'J-FLIX is free and open source. Releases, changes and bug reports are on GitHub.'),
      tip({ label: 'Performance overlay', value: hudEnabled() ? 'On' : 'Off', run: () => { setHud(!hudEnabled()); build(); } },
        'Frames per second, the slowest frame and how fast a key press shows, in a corner of the screen.'),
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
    'Starting up': icons.sparkles, Sound: icons.audio,
  };

  // A category's sections: its rows split at each heading (rows before the
  // first, a section named as the category).
  function sectionsOf(cat) {
    const all = cat.rows();
    if (cat.single) return [{ name: cat.name, icon: cat.icon, rows: all }];
    const out = [];
    all.forEach(r => {
      if (r.heading && !r.sub) { out.push({ name: r.heading, icon: SECTION_ICONS[r.heading] || cat.icon, rows: [] }); return; }
      if (!out.length) out.push({ name: cat.name, icon: cat.icon, rows: [] });
      out[out.length - 1].rows.push(r);
    });
    return out.filter(sec => sec.rows.some(r => !r.heading));
  }

  // A section's values in short: its first three settings'.
  // (A long value, such as a chapter pattern, is left out.)
  const summary = sec => sec.rows.filter(r => !r.heading && r.value && String(r.value).length <= 40).slice(0, 3).map(r => r.value).join('  ·  ');
  const single = () => sections.length === 1;
  // A section with just one setting (Starting up, Buttons…) is listed as that
  // setting, changed in place, rather than a level of its own.
  const lone = sec => { const rows = sec.rows.filter(r => !r.heading); return rows.length === 1 && rows.length === sec.rows.length ? rows[0] : null; };
  const inPlace = it => it && it.adjust && (level === 'rows' || it.lone);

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
    else if (level === 'sections') items = sections.map((sec, i) => lone(sec) ? Object.assign(lone(sec), { lone: true }) : { label: sec.name, value: summary(sec), chevron: true, run: () => enterSection(i) });
    else items = sections[secIndex] ? sections[secIndex].rows : [];
    const inSection = level === 'rows' && !single();
    setText(eyebrow, inSection ? cat.name : '');
    setText(titleEl, level === 'cats' ? 'Settings' : inSection ? sections[secIndex].name : cat.name);
    list.innerHTML = '';
    index = Math.max(0, Math.min(index, items.length - 1));
    if (items[index] && items[index].heading) index = nextRow(index, 1);
    items.forEach(it => {
      if (it.heading) { it.el = h('div', 'setting-head', list); it.el.textContent = it.heading; return; }
      it.el = h('div', 'setting' + (inPlace(it) ? ' setting-adjust' : ''), list);
      h('span', 'setting-label', it.el).textContent = it.label;
      const value = h('span', 'setting-value', it.el);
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
    const move = dir => {
      const n = (level() + dir + names.length) % names.length;
      keys.forEach((k, i) => setPref(k, i < n));
      republishPreview(); // the TV's home bar blurs pictures and titles too
      build();
    };
    return { label: 'Hide spoilers', value: names[level()], run: () => move(1), adjust: move };
  }

  // Seconds the player's skip buttons jump; ◀▶ or OK steps through SKIP_STEPS.
  function stepRow(label, key) {
    const move = dir => {
      const i = Math.max(0, SKIP_STEPS.indexOf(pref(key)));
      setPref(key, SKIP_STEPS[(i + dir + SKIP_STEPS.length) % SKIP_STEPS.length]);
      build();
    };
    return { label, value: pref(key) + ' seconds', run: () => move(1), adjust: move };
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
      { label: 'Theme', value: themeName(), run: () => moveTheme(1), adjust: moveTheme },
      { label: 'Background', value: ambientOn() ? 'Artwork colours' : 'Theme colour', run: () => { setAmbient(!ambientOn()); build(); } },
      // ◀▶ picks a swatch (live preview), OK cycles.
      { label: 'Accent colour', value: accentName(), swatches: accents(), run: () => { nextAccent(); build(); },
        adjust: dir => { setAccent(accentIndex() + dir); build(); } },
    ];
    if (themeId() !== 'custom') {
      rows.push({ label: 'Customise', value: 'Make your own from ' + themeName(), run: () => { setTheme('custom'); build(); } });
      return rows;
    }
    const c = customTheme();
    const roles = Object.keys(ROLES);
    const moveRole = dir => { editRole = roles[(roles.indexOf(editRole) + dir + roles.length) % roles.length]; build(); };
    rows.push({ heading: 'Custom colours', sub: true });
    rows.push({ label: 'Edit', value: ROLES[editRole] + '  ' + c[editRole], run: () => moveRole(1), adjust: moveRole,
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
      rows.push({ label, value: fmt(hsb[k]), run: () => move(1), adjust: move, slider: { pos: hsb[k] / HSB_MAX[k], track: tracks[k] } });
    });
    const presets = Object.keys(THEMES);
    const moveCopy = dir => { copyFrom = presets[(presets.indexOf(copyFrom) + dir + presets.length) % presets.length]; build(); };
    rows.push({ label: 'Start from', value: THEMES[copyFrom].name, action: 'OK copies its colours', adjust: moveCopy,
      swatches: ['bg', 'surface', 'text', 'accent'].map(r => ({ hex: THEMES[copyFrom][r] })),
      run: () => { copyIntoCustom(copyFrom); build(); } });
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
    return { label, value: v.length > 34 ? v.slice(0, 33) + '…' : v, run: () => edit() };
  }

  // Playback → Subtitles: the same look as the player's Options (saved as indexes).
  function subRow(label, key, names) {
    const step = dir => {
      const st = loadSubStyle();
      st[key] = (st[key] + dir + names.length) % names.length;
      saveSubStyle(st);
      build();
    };
    return { label, value: names[loadSubStyle()[key] % names.length], run: () => step(1), adjust: step };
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
  // ◀▶ step through the values; OK the next one, or with a long list
  // (more than LIST_FROM) a list to pick from.
  function cycleRow(label, key, map) {
    const keys = Object.keys(map);
    const run = keys.length > LIST_FROM ? () => pickFrom(label, key, map) : () => cycle(key, map, 1);
    return { label, value: map[pref(key)] || map[keys[0]], run, adjust: dir => cycle(key, map, dir) };
  }
  function pickFrom(title, key, map) {
    const now = String(pref(key));
    showMenu({ title, items: Object.keys(map).map(k => ({ label: map[k], on: k === now,
      run: () => { setPref(key, k); build(); } })) });
  }
  const moveSaverScene = dir => cycle('screensaverScene', SAVER_SCENES, dir);
  const moveSaverStyle = dir => cycle('screensaverLogo', SAVER_STYLES, dir);

  function moveDensity(dir) {
    const i = Math.max(0, DENSITY_STEPS.indexOf(pref('libraryDensity')));
    setPref('libraryDensity', DENSITY_STEPS[Math.max(0, Math.min(DENSITY_STEPS.length - 1, i + dir))]);
    build();
  }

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
      const sections = await server.sections().catch(() => []);
      const [lists, cols] = await Promise.all([
        server.playlists().catch(() => []),
        Promise.all(sections.map(s => server.collections(s.key, 0, 100).then(r => r.items.map(c => Object.assign({ librarySectionID: s.key }, c)), () => []))),
      ]);
      extraList = lists.map(p => ({ item: p, note: 'playlist' }))
        .concat([].concat.apply([], cols).map(c => ({ item: c, note: 'collection' })));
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
  let tracks = null; // the account's profile, once read
  let tracksFailed = false;
  let tracksLoading = null;
  // which: 'languages' (Account: audio and subtitle language) or 'subtitles'
  // (Playback → Subtitles: when they show, SDH, forced).
  function trackRows(which) {
    const langs = which === 'languages';
    const rows = langs ? [{ heading: 'Languages' }] : [];
    if (!tracks) {
      if (!tracksFailed && !tracksLoading) tracksLoading = trackSettings().then(p => { tracks = p; if (el.isConnected) build(); }, () => { tracksFailed = true; if (el.isConnected) build(); });
      return rows.concat([{ label: langs ? 'Languages' : 'When subtitles show', value: tracksFailed ? 'Plex didn\u2019t answer' : 'Looking\u2026', run: () => {} }]);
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
    const modeRow = (label, field, map, help) => tip({ label, value: map[tracks[field]] || map[0], run: () => step(field, map)(1), adjust: step(field, map) }, help + ACCOUNT);
    if (langs) {
      return rows.concat([
        tip({ label: 'Audio language', value: tagName(tracks.defaultAudioLanguage), run: () => pickTag('defaultAudioLanguage', 'Audio language') },
          'Titles start with audio in this language when they have it.' + ACCOUNT),
        tip({ label: 'Subtitle language', value: tagName(tracks.defaultSubtitleLanguage), run: () => pickTag('defaultSubtitleLanguage', 'Subtitle language') },
          'The language subtitles are picked in.' + ACCOUNT),
      ]);
    }
    return rows.concat([
      modeRow('Subtitles', 'autoSelectSubtitle', SUBTITLE_MODES, 'When titles start with subtitles on, in your subtitle language (Account).'),
      modeRow('SDH subtitles', 'defaultSubtitleAccessibility', SDH_MODES, 'Subtitles for the deaf and hard of hearing, with sounds like [door slams].'),
      modeRow('Forced subtitles', 'defaultSubtitleForced', FORCED_MODES, 'Short subtitles only for signs and lines in another language.'),
    ]);
  }

  let barSections = null;
  async function editTopBar(focus = 0) {
    if (!barSections) barSections = await session.server.sections().catch(() => []);
    const entries = barSections.map(s => ({ navId: 'section:' + s.key, title: s.title }))
      .concat([{ navId: 'shelves', title: 'Pinned' }])
      .concat(NAV_ICONS.map(([id, title]) => ({ navId: id, title: title + (id === 'collections' || id === 'playlists' ? '  (when there are any)' : '') })));
    const list = arrangeNav(entries, { keepHidden: true });
    const ids = list.map(e => e.navId);
    let menu = null;
    // Menu rows: the entries, with the pinned ones listed under Pinned.
    const rows = [];
    list.forEach((e, i) => {
      rows.push({ entry: e, i });
      if (e.navId === 'shelves') barShelves().forEach(sh => rows.push({ shelf: sh }));
    });
    const reopen = row => { menu.close(); editTopBar(row); };
    const items = rows.map((r, ri) => {
      if (r.shelf) {
        const sh = r.shelf;
        return {
          icon: sh.kind === 'playlist' ? icons.list : icons.collection,
          label: sh.title,
          className: 'menu-nested',
          run() { unpinShelf(sh.ratingKey); reopen(Math.min(ri, rows.length - 2)); },
          adjust: dir => { if (moveShelf(sh.ratingKey, dir)) reopen(ri + dir); },
        };
      }
      const e = r.entry, i = r.i;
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
          if (!t.order.length) t.order = ids.slice();
          setTopBar(t);
          reopen(ri);
        },
        adjust: dir => {
          const j = i + dir;
          if (j < 0 || j >= ids.length) return;
          const t = ids[i]; ids[i] = ids[j]; ids[j] = t;
          setTopBar({ order: ids, hidden: topBar().hidden });
          // Where the moved entry lands, counting the pinned rows under Pinned.
          const pinned = barShelves().length;
          let row = 0;
          for (let k = 0; k < j; k++) row += 1 + (ids[k] === 'shelves' ? pinned : 0);
          reopen(row);
        },
      };
    }).concat([null, { label: 'Back to the usual order, all shown', run: () => { setTopBar({ order: [], hidden: [] }); build(); } }]);
    menu = showMenu({ title: 'Top bar', subtitle: 'OK shows, hides or unpins  ·  ◀ ▶ move up or down', items, focus, onClose: build, oneLine: true });
  }

  // Home, or a library to open at launch (Back from it goes to Home).
  let sectionList = null;
  function startLabel() {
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
    return { label: 'Auto-refresh', value: m ? 'Every ' + (m === 1 ? 'minute' : m + ' minutes') : 'Only when opened', run: () => move(1), adjust: move };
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
    return { label: 'Screensaver', value: m ? 'After ' + saverTime(m) : 'Off', run: () => move(1), adjust: move };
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

  // Up next: how long the countdown runs before the next episode plays, or off.
  // Passout protection: how long autoplay runs with no key press before asking.
  function stillWatchingRow() {
    const move = dir => {
      const i = Math.max(0, STILL_WATCHING_STEPS.indexOf(pref('stillWatching')));
      setPref('stillWatching', STILL_WATCHING_STEPS[(i + dir + STILL_WATCHING_STEPS.length) % STILL_WATCHING_STEPS.length]);
      build();
    };
    const hrs = pref('stillWatching');
    return { label: 'Still watching?', value: hrs ? 'Ask after ' + hrs + (hrs === 1 ? ' hour' : ' hours') : 'Never ask', run: () => move(1), adjust: move };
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
    return { label: 'Still watching? by episodes', value: n ? 'Ask after ' + n + ' episodes' : 'No limit', run: () => move(1), adjust: move };
  }

  function trailersRow() {
    const move = dir => { setPref('cinemaTrailers', (pref('cinemaTrailers') + dir + 6) % 6); build(); };
    const n = pref('cinemaTrailers');
    return { label: 'Cinema trailers', value: n ? n + (n === 1 ? ' trailer' : ' trailers') + ' and the server\'s pre-roll' : 'Off', run: () => move(1), adjust: move };
  }

  function autoplayRow() {
    const move = dir => {
      const i = Math.max(0, AUTOPLAY_STEPS.indexOf(pref('autoplay')));
      setPref('autoplay', AUTOPLAY_STEPS[(i + dir + AUTOPLAY_STEPS.length) % AUTOPLAY_STEPS.length]);
      build();
    };
    const s = pref('autoplay');
    return { label: 'Autoplay next episode', value: s ? 'After ' + s + ' seconds' : 'Off', run: () => move(1), adjust: move };
  }

  // Library → Requests (Seerr), with Seerr's API key (the
  // TV can't keep Seerr's sign-in cookie; plex/seerr.js).
  function requestRows() {
    const rows = [{ heading: 'Requests (Seerr)' },
      tip({ label: 'Requests', value: pref('requests') ? 'On' : 'Off', run: () => { setPref('requests', !pref('requests')); seerr.reset(); build(); } },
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
    const row = { label, value: shown, run: async () => {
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

  // Account → Shared with you: servers other people share with this account,
  // each on or off. On, its titles join Home and search, and a title on both
  // servers offers its copy there as a version. Asked of plex.tv once per visit.
  let sharedList = null;
  let sharedAsked = false;
  function sharedRows() {
    if (!sharedAsked) {
      sharedAsked = true;
      listShared().then(list => { sharedList = list; if (el.isConnected) build(); });
    }
    if (sharedList && !sharedList.length) return [];
    const rows = [{ heading: 'Shared with you' }];
    if (!sharedList) return rows.concat([{ label: 'Servers shared with you', value: 'Looking…', run: () => {} }]);
    return rows.concat(sharedList.map(r => {
      const id = r.clientIdentifier;
      const owner = r.sourceTitle || '';
      const reached = session.shared.some(sv => sv.id === id);
      const value = !sharedOn(id) ? 'Off' : reached ? 'On' : 'On · not reached';
      return tip({ label: r.name + (owner ? ' · ' + owner : ''), value, run: () => {
        setSharedOn(id, !sharedOn(id));
        build();
        connectShared().then(() => { if (el.isConnected) build(); });
      } }, 'Show ' + (owner ? owner + '\u2019s' : 'this') + ' server beside yours: its titles on Home and in search, '
        + 'and its copy of a title as a version on that title\u2019s page. Off at first.');
    }), [tip(toggleRow('Shared server icon', 'serverDot'),
      'A small people icon in the shared server\u2019s colour on the posters of its titles, and whose server it is on their pages, so you can tell them from yours.')]);
  }

  function toggleRow(label, key) {
    return { label, value: pref(key) ? 'On' : 'Off', run: () => { setPref(key, !pref(key)); build(); } };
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
    const qr = level === 'rows' && it && it.qr;
    preview.style.display = showPreview ? '' : 'none';
    sideIcon.style.display = showPreview || qr ? 'none' : '';
    sideQr.style.display = qr ? '' : 'none';
    if (qr && sideQr._url !== qr) {
      sideQr._url = qr;
      const code = qrcode(0, 'M');
      code.addData(qr);
      code.make();
      sideQr.innerHTML = code.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    }
    if (!showPreview && sideIcon._icon !== icon) { sideIcon._icon = icon; sideIcon.innerHTML = icon || ''; }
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
    showMenu({ title: 'Reset top bar and Home rows?', subtitle: 'For ' + (session.user ? session.user.title : 'this user') + ': the usual order, nothing hidden. What you pinned stays pinned.',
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
          if (level === 'rows' && !single()) { level = 'sections'; index = secIndex; build(); return true; }
          if (level !== 'cats') { level = 'cats'; index = catIndex; build(); return true; }
          return false;
      }
      return true;
    },
  };
}
