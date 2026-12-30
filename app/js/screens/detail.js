// Detail page for a movie, show or episode (opening a season jumps straight to its episodes).
import { addClock } from '../ui/clock.js';
import { getRewatch, setRewatch } from '../util/rewatch.js';
import { showLogo } from '../ui/logo.js';
import { h, setText, setSummary, setTransform, toggleClass, fitTitle } from '../util/dom.js';
import { useAmbience, HeroArt } from '../ui/backdrop.js';
import { Row } from '../ui/row.js';
import { session, serverOf } from '../session.js';
import { otherCopies, serverDot } from '../plex/shared.js';
import { metaLine, clock, episodeLabel, mediaFlags, duration, edition } from '../util/format.js';
import { clearLogo } from './home.js';
import { renderRatings } from '../ui/ratings.js';
import * as icons from '../ui/icons.js';
import * as router from '../router.js';
import { playItem, playEpisodes, openPerson, itemMenu, selectEpisode } from '../nav.js';
import { enabled as seerrEnabled } from '../plex/seerr.js';
import { openRequest, requestLabel } from '../ui/request.js';
import { warm as warmDiscover, discoverId, onWatchlist, setWatchlisted, isWatchlistedCached, cachedDetails, loadDetails, metadata as discoverMetadata, related as discoverRelated, reviewsFor, reviewComments, activity as activityOf, missing as missingIn, merged } from '../plex/discover.js';
import { error } from '../util/log.js';
import { playTheme, leaveTheme } from '../ui/themeMusic.js';
import { spoiler, ago, episodeTitle } from '../ui/tile.js';
import { blurSummary } from '../ui/spoilertext.js';
import { showMenu } from '../ui/menu.js';
import * as store from '../util/store.js';
import { pref, hidesWatched, isWatched, originalTitleMode } from '../util/prefs.js';
import { latinTitle, cachedLatin } from '../plex/latin.js';
import { W, H } from '../util/screen.js';
import { recordChoice, showTracks, setShowTracks, showLanguages, languageName, resolveTracks, availableSubtitleLabel, isForced } from '../player/tracks.js';
import { trackSettings, cachedTrackSettings, tagName } from '../plex/tracklangs.js';
import { onTitleChange } from '../plex/events.js';
import { fixStills } from '../plex/stills.js';
import { RatingGrid } from '../ui/ratinggrid.js';
import { titlePlays, withFeed } from '../plex/serverplays.js';

const SHIFT = 400; // how far the body slides up to reveal seasons/episodes

export function DetailScreen(initial, { autoplay = false } = {}) {
  const el = h('div', 'screen detail loading');
  // Hold the body briefly (up to 300ms) so full metadata and logo land before painting.
  let revealedPage = false;
  function revealPage() {
    if (revealedPage) return;
    revealedPage = true;
    clearTimeout(revealTimer);
    el.classList.remove('loading');
  }
  const revealTimer = setTimeout(revealPage, 500);
  // All of it is someone else's (its episodes, its related titles): no dot on each tile.
  if (serverOf(initial) !== session.server) el.classList.add('shared-lib');
  const ambience = useAmbience(initial.UltraBlurColors);
  const art = new HeroArt(el, 'hero-art detail-art');
  const body = h('div', 'detail-body', el);
  const pageClock = addClock(el, { page: true }); // Settings → Appearance → Clock on detail pages
  const logo = h('img', 'detail-logo', body);
  const title = h('h1', 'detail-title', body);
  const original = h('div', 'detail-original', body); // its name in its own language
  const sub = h('div', 'detail-sub', body);
  const metaRow = h('div', 'detail-meta', body);
  const meta = h('span', '', metaRow);
  const ratingsEl = h('span', 'ratings', metaRow);
  const tags = h('div', 'detail-tags', body);
  const advisoryEl = h('div', 'detail-advisory', body); // Common Sense Media, from plex.tv
  // The summary, blurred for an unwatched episode when spoilers are hidden,
  // with Reveal summary over it (▲ from the buttons, then OK).
  const summaryWrap = h('div', 'summary-wrap', body);
  const summary = h('p', 'detail-summary', summaryWrap);
  const reveal = h('div', 'btn reveal-btn', summaryWrap);
  reveal.innerHTML = icons.eyeOff;
  h('span', '', reveal).textContent = 'Reveal summary';
  const actionsEl = h('div', 'detail-actions', body);
  const buttonsEl = h('div', 'detail-buttons', actionsEl);
  const flagsEl = h('div', 'detail-flags', actionsEl);
  const seasonsEl = h('div', 'detail-seasons', body);
  const episodesWrap = h('div', 'detail-episodes', body);
  const castWrap = h('div', 'detail-cast', body);
  const shelvesEl = h('div', 'detail-shelves', body);
  // Full synopsis when the one on the page is clipped.
  const more = h('div', 'detail-more hidden', el);
  const moreBox = h('div', 'detail-more-box', more);
  const moreTitle = h('h2', 'detail-more-title', moreBox);
  const moreText = h('div', 'detail-more-text', moreBox);
  h('div', 'detail-more-hint', moreBox).textContent = '▲▼ Scroll · OK or Back to close';

  let item = initial;
  // Everything on this page comes from the server the title is on.
  const srv = serverOf(initial);
  let buttons = [];
  let buttonIndex = 0;
  let seasons = [];
  let seasonIndex = 0;
  let seasonRow = null;
  let seasonInfo = initial.type === 'season' ? initial : null;
  let episodes = null;
  let cast = null;
  let shelves = [];         // [{ row, wrap }]: extras, collections, related; zones 'shelf0'…
  let shelvesFor = null;    // ratingKey the shelves were built for
  let watchlisted = item.type !== 'episode' ? isWatchlistedCached(discoverId(item)) : null;   // plex.tv Watchlist membership; seeded from cache
  // The same title on your other servers ({ server, item }), for the version picker.
  let copies = [];
  let copiesFor = null;
  let zone = 'buttons';
  let alive = true;
  let shown = false;
  let plays = 0; // player runs seen at the last onShow
  let visible = false;
  let revealed = false; // Show summary pressed (spoilers hidden)
  let acts = [];         // you and friends with this title (Plex's activity feed)
  let actsFor = null;
  let actAnimate = false;

  const isShowLike = () => item.type === 'show';

  // Settings → Title pages → Original title: as IMDb has it, under the title
  // (often a logo with the title drawn in), when the server's differs; as
  // written, in Latin letters (plex/latin.js, looked up once), or both.
  function renderOriginal() {
    const mode = originalTitleMode();
    const o = (item.originalTitle || '').trim();
    const name = (item.title || '').toLowerCase();
    if (mode === 'off' || item.type === 'episode' || !o || o.toLowerCase() === name) { setText(original, ''); return; }
    if (mode === 'original') { setText(original, 'Original title: ' + o); return; }
    const show = latin => {
      const useful = latin && latin.toLowerCase() !== name && latin !== o;
      if (mode === 'latin') setText(original, 'Original title: ' + (latin || o));
      else setText(original, 'Original title: ' + o + (useful ? '  (' + latin + ')' : ''));
      if (mode === 'latin' && latin && latin.toLowerCase() === name) setText(original, '');
    };
    const cached = cachedLatin(item);
    if (cached !== undefined) { show(cached); return; }
    // Not looked up yet: nothing in Latin mode until it's known, the original in Both.
    setText(original, mode === 'both' ? 'Original title: ' + o : '');
    const asked = item;
    latinTitle(item).then(latin => { if (item === asked) show(latin); });
  }

  // Hide spoilers with titles: "Episode 3" until Reveal shows the summary (and the title).
  const subText = () => item.type === 'episode' ? episodeLabel(item) + '   ' + episodeTitle(item, { ignoreSpoiler: revealed }) + (item.missing ? '   ·   Not in your library' : '') : (item.tagline || '');

  function renderHeader() {
    const server = srv;
    const logoPath = clearLogo(item);
    const showTitle = item.type === 'episode' ? item.grandparentTitle : item.title;
    showLogo(logo, title, logoPath ? server.image(logoPath, 720, 240, { format: 'png' }) : '', showTitle, () => fitTitle(title, 70, 42));
    setText(sub, subText());
    renderOriginal();
    setText(meta, metaLine(item, { score: false, edition: false }));
    renderRatings(ratingsEl, item);
    flagsEl.innerHTML = '';
    // From someone else's server: whose, first (its dot as on the posters).
    const from = serverOf(item);
    if (from !== session.server && pref('serverDot')) {
      const f = h('span', 'flag flag-stream flag-server', flagsEl);
      f.innerHTML = serverDot(from);
      h('span', '', f).textContent = (from.owner || from.name) + '\u2019s server';
    }
    // The edition (Director's Cut, IMAX…) first, as a chip of its own.
    const ed = item.type === 'movie' ? edition(item) : '';
    if (ed) {
      const f = h('span', 'flag flag-stream flag-edition', flagsEl);
      f.innerHTML = icons.film;
      h('span', '', f).textContent = ed;
    }
    const chips = streamChips();
    mediaFlags(item).filter(f => !(chips.length && f === 'Subtitles')).forEach(f => { h('span', 'flag', flagsEl).textContent = f; });
    chips.forEach(c => {
      const f = h('span', 'flag flag-stream', flagsEl);
      f.innerHTML = c.icon;
      h('span', '', f).textContent = c.text;
    });
    const genres = (item.Genre || []).slice(0, 3).map(g => g.tag);
    const people = (item.Director || []).slice(0, 1).map(d => 'Directed by ' + d.tag);
    setText(tags, genres.concat(people).join('\u00a0\u00a0\u00a0'));
    renderAdvisory();
    // Settings → Title pages → Hide spoilers: an unwatched episode's summary is
    // blurred until Show summary is pressed.
    setSummary(summary, item.summary || '');
    blurSummary(summaryWrap, summary, hidden());
    ambience.set(item.UltraBlurColors);
    toggleClass(el, 'episode-page', item.type === 'episode');
    const artPath = item.type === 'episode' ? (item.grandparentArt || item.art) : item.art;
    art.set(server.image(artPath, 1344, 756));
  }

  // From the title's plex.tv record: Common Sense Media's age under the tags,
  // and a Reviews button when Rotten Tomatoes critics are quoted.
  function renderAdvisory() {
    if (item.missing && !item.remote) { advisoryEl.innerHTML = ''; return; }
    const d = cachedDetails(item);
    if (d === undefined) {
      const was = item;
      loadDetails(item).then(() => { if (alive && item === was) { renderAdvisory(); renderButtons(); } });
    }
    const a = pref('showAdvisory') && d && d.advisory;
    advisoryEl.innerHTML = '';
    if (!a) return;
    if (a.age) h('span', 'advisory-age', advisoryEl).textContent = a.age + '+';
    if (a.line) h('span', 'advisory-line', advisoryEl).textContent = a.line;
    else if (!a.age) h('span', 'advisory-line', advisoryEl).textContent = 'Common Sense Media';
  }

  // Settings → Appearance → Reviews (plex/discover.js).
  const loadReviews = () => reviewsFor(item);

  // OK on a review card: the whole review.
  // A Plex user's review comes with its comments under it.
  function openReview(r) {
    setText(moreTitle, r.author + (r.critic ? '  ·  ' + r.source : r.date ? '  ·  ' + ago(r.date) : ''));
    moreText.innerHTML = '';
    const q = h('div', 'review', moreText);
    if (r.rating != null) h('div', 'review-stars', q).textContent = '★'.repeat(Math.floor(r.rating / 2)) + (r.rating % 2 ? '½' : '');
    h('div', 'review-text', q).textContent = '“' + r.text + '”';
    if (r.reactions) h('div', 'review-by', q).textContent = '♥ ' + r.reactions;
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
    if (!r.comments) return;
    h('div', 'side-heading', moreText).textContent = 'Comments (' + r.comments + ')';
    const list = h('div', '', moreText);
    setText(list, 'Loading…');
    reviewComments(r).then(cs => {
      if (!list.parentNode) return; // closed, or another opened
      list.innerHTML = '';
      if (!cs.length) { setText(list, 'Couldn\'t load them.'); return; }
      cs.forEach(c => sideEntry(list, c.author, c.avatar, c.author, ago(c.date) + (c.reactions ? '   ·   ♥ ' + c.reactions : ''), c.text));
    });
  }

  // An entry on a side page: a round picture (or initials), a line in bold,
  // a dim line, and text under them.
  function sideEntry(parent, name, avatar, head, dim, text) {
    const e = h('div', 'side-entry', parent);
    face(e, name, avatar, 'side-face');
    const t = h('div', 'side-body', e);
    h('div', 'side-head', t).textContent = head;
    if (dim) h('div', 'side-dim', t).textContent = dim;
    if (text) h('div', 'side-text', t).textContent = text;
  }

  function face(parent, name, avatar, cls) {
    const f = h('div', cls, parent);
    f.textContent = name.split(' ').slice(0, 2).map(w => w.charAt(0)).join('').toUpperCase();
    if (avatar) {
      const img = h('img', '', f);
      img.alt = '';
      img.onerror = () => { img.style.display = 'none'; };
      img.src = avatar;
    }
    return f;
  }

  // --- Activity by you and friends ------------------------------------------
  const me = n => {
    const u = session.user || {};
    return !!n && [u.username, u.title].some(x => x && x.toLowerCase() === n.toLowerCase());
  };
  // Each person once, in the feed's order.
  function people() {
    const seen = {};
    return acts.filter(a => !seen[a.name] && (seen[a.name] = true));
  }
  // "You & Anna", "You +2" for the compact button on the action row.
  function names(list) {
    const n = list.map(a => (me(a.name) ? 'You' : a.name));
    n.sort((a, b) => (b === 'You') - (a === 'You'));
    if (n.length <= 2) return n.join(' & ');
    return n[0] + ' +' + (n.length - 1);
  }
  const hasActivity = () => acts.length > 0 && pref('showActivity') && item.type !== 'episode' && actsFor === item.ratingKey;

  function loadActivity() {
    if (!pref('showActivity') || (item.type !== 'movie' && item.type !== 'show') || actsFor === item.ratingKey) return;
    const key = item.ratingKey;
    // On your own server, everyone who played it too, whatever they share.
    Promise.all([activityOf(item).catch(() => []), item.remote || item.missing ? [] : titlePlays(serverOf(item), item)]).then(async ([feed, plays]) => {
      if (!alive || item.ratingKey !== key) return;
      const a = withFeed(plays, feed);
      // Preload & decode the up-to-3 avatars before showing the button so
      // initials never flash before the profile pictures appear.
      const seen = {};
      const avatars = a.filter(x => !seen[x.name] && (seen[x.name] = true)).slice(0, 3).map(x => x.avatar).filter(Boolean);
      if (avatars.length) {
        const waitAll = Promise.all(avatars.map(url => new Promise(done => {
          const im = new Image();
          im.onload = () => (im.decode ? im.decode().then(done, done) : done());
          im.onerror = done;
          im.src = url;
        })));
        await Promise.race([waitAll, new Promise(r => setTimeout(r, 600))]);
        if (!alive || item.ratingKey !== key) return;
      }
      acts = a;
      actsFor = key;
      actAnimate = revealedPage && a.length > 0;
      renderButtons();
      actAnimate = false;
    }, () => {});
  }

  function openActivity() {
    setText(moreTitle, 'Activity');
    moreText.innerHTML = '';
    const t = item.title || '';
    acts.forEach(a => sideEntry(moreText, a.name, a.avatar, (me(a.name) ? 'You' : a.name) + (a.now ? (me(a.name) ? ' are' : ' is') + ' watching' + (a.episode ? ' ' + a.episode : '') : a.watched ? ' watched' + (a.episode ? ' ' + a.episode : '') : ' added to Watchlist'),
      a.now ? 'now' : ago(a.date), t));
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
  }

  function isFullyWatchedShow() {
    return item.type === 'show' && item.leafCount > 0 && item.viewedLeafCount >= item.leafCount;
  }

  let rewatchEp = null;
  function loadRewatchEp() {
    const rk = item.type === 'show' ? getRewatch(item) : null;
    if (!rk) { rewatchEp = null; return; }
    if (rewatchEp && String(rewatchEp.ratingKey) === rk) return;
    const fromList = episodes && episodes.items.find(e => String(e.ratingKey) === rk);
    if (fromList) { rewatchEp = fromList; return; }
    const srv = serverOf(item);
    if (!srv) return;
    srv.metadata(rk).then(ep => {
      if (alive && ep && getRewatch(item) === rk) { rewatchEp = ep; renderButtons(); }
    }).catch(() => {});
  }

  function target() {
    // What Play acts on: the item itself, or for a show the next episode.
    if (item.missing || item.remote) return null; // not in the library
    if (!isShowLike()) return item;
    if (item.type === 'show') {
      const rk = getRewatch(item);
      if (rk) {
        if (rewatchEp && String(rewatchEp.ratingKey) === rk) return rewatchEp;
        const fromList = episodes && episodes.items.find(e => String(e.ratingKey) === rk);
        if (fromList) { rewatchEp = fromList; return fromList; }
        loadRewatchEp();
      }
    }
    if (item.onDeck) return item.onDeck;
    if (!episodes) return null;
    const eps = episodes.items.filter(e => !e.missing);
    return eps.find(e => e.viewOffset) || eps.find(e => !e.viewCount) || eps[0] || null;
  }

  // The Request button and, once Seerr has it, its word ("Waiting for approval").
  let reqLabel = '';
  let reqFor = null;
  function wantsRequest() {
    if (!seerrEnabled()) return false;
    if (item.remote) return item.type === 'movie' || item.type === 'show';
    if (item.type === 'episode') return !!item.missing;
    return item.type === 'show' && (seasons.some(s => s.missing) || !!(episodes && episodes.items.some(e => e.missing)));
  }
  function refreshRequest() {
    const it = item;
    if (!wantsRequest() || it.type === 'show') return;
    reqFor = it;
    requestLabel(it).then(l => { if (alive && item === it && l !== reqLabel) { reqLabel = l; renderButtons(); } });
  }

  const btnByKey = new Map(); // key → { el, sig }
  function renderButtons() {
    if (reqFor !== item) { reqLabel = ''; if (wantsRequest()) setTimeout(refreshRequest, 0); reqFor = item; }
    const specs = [];
    const add = (key, icon, label, run, extra) => specs.push({ key, icon, label, run, extra: extra || '' });
    const t = target();
    if (t) {
      const prefix = isShowLike() ? episodeLabel(t) + '  ' : '';
      const startPlay = () => {
        if (!isShowLike() && allVersions().length > 1) pickVersion(0);
        else playItem(t, { offset: 0 });
      };
      const rewatchKey = item.type === 'show' ? getRewatch(item) : null;
      const fullyWatched = isFullyWatchedShow();
      if (t.viewOffset) {
        const left = t.duration ? duration(t.duration - t.viewOffset) : '';
        add('resume', t.duration ? icons.resume(t.viewOffset / t.duration) : icons.play,
          'Resume ' + prefix + (left ? '· ' + left + ' left' : clock(t.viewOffset)), () => resumeTarget(t));
      } else if (item.type === 'show' && fullyWatched && !rewatchKey) {
        add('play', icons.restart, 'Begin Rewatch', () => {
          setRewatch(item, t.ratingKey);
          rewatchEp = t;
          playItem(t, { offset: 0 });
        });
      } else if (item.type === 'show' && (rewatchKey || item.viewedLeafCount > 0)) {
        add('play', icons.play, 'Resume ' + prefix.trim(), startPlay);
      } else {
        add('play', icons.play, isShowLike() ? 'Play ' + prefix.trim() : 'Play', startPlay);
      }
    }
    if (item.type === 'show') {
      add('shuffle', icons.shuffle, 'Shuffle', () => playEpisodes(item, { random: true }));
    }
    const hasRatings = item.type === 'show' && !item.remote && !!episodes && episodes.items.some(e => !e.missing);
    if (hasRatings) add('ratings', icons.columns, store.get('showRatings', false) ? 'Hide ratings' : 'Ratings', () => { store.set('showRatings', !store.get('showRatings', false)); renderButtons(); });
    if (!hidden() && summary.scrollHeight > summary.clientHeight + 2) add('synopsis', icons.info, 'Synopsis', openMore);
    if (item.type === 'episode' && seasonInfo && seasonInfo.summary) add('seasonSynopsis', icons.info, 'Season synopsis', openSeasonSynopsis);
    const trailer = item.type === 'movie' && item.Extras && (item.Extras.Metadata || []).find(x => x.subtype === 'trailer');
    if (trailer) add('trailer', icons.film, 'Trailer', () => playItem(trailer, { offset: 0 }));
    const wlId = item.type !== 'episode' && discoverId(item);
    if (wlId && (!item.missing || item.remote)) {
      add('watchlist', watchlisted ? icons.bookmarkFilled : icons.bookmark, watchlisted ? 'On Watchlist' : 'Watchlist', () => {
        const next = !watchlisted;
        setWatchlisted(wlId, next).then(() => { watchlisted = next; renderButtons(); }, e => error('watchlist failed', e));
      });
    }
    // Seerr: a missing episode (its season, or alone through Sonarr), or a
    // show with missing seasons or episodes.
    if (wantsRequest()) add('request', icons.plusCircle, reqLabel || 'Request', () => openRequest(item, refreshRequest));
    if (item.type === 'episode' && item.grandparentRatingKey) {
      add('show', icons.tv, 'Go to show', () => router.push(DetailScreen({ ratingKey: item.grandparentRatingKey, type: 'show', title: item.grandparentTitle, $srv: item.$srv })));
    }
    if (hasActivity()) {
      const ps = people();
      const actNames = names(ps);
      const actSig = ps.slice(0, 3).map(p => (p.name || '') + '|' + (p.avatar || '')).join(',') + '\0' + actNames;
      specs.push({
        key: 'activity', sig: actSig, run: openActivity,
        make() {
          const b = h('div', 'btn btn-activity' + (actAnimate ? ' btn-enter' : ''));
          const faces = h('div', 'act-faces', b);
          ps.slice(0, 3).forEach(p => face(faces, p.name, p.avatar, 'act-face'));
          h('span', '', b).textContent = actNames;
          return b;
        },
      });
    }
    // ⋯: everything else (the same menu as holding OK), with audio and
    // subtitles first.
    if (!item.missing) add('more', icons.dots, '', () => moreMenu(), 'btn-icon');

    // Reconcile buttons in place by key so adding async buttons (e.g. Friends
    // activity, Watchlist, Trailer) never destroys or flickers the focused button.
    const keep = new Set(specs.map(s => s.key));
    for (const [k, rec] of btnByKey.entries()) {
      if (!keep.has(k)) {
        if (rec.el.parentNode === buttonsEl) buttonsEl.removeChild(rec.el);
        btnByKey.delete(k);
      }
    }
    buttons = [];
    const needMeasure = [];
    specs.forEach((s, i) => {
      const sig = s.sig != null ? s.sig : (s.icon + '\0' + s.label + '\0' + s.extra);
      let rec = btnByKey.get(s.key);
      if (!rec) {
        let b;
        if (s.make) {
          b = s.make();
        } else {
          b = h('div', 'btn' + (s.extra ? ' ' + s.extra : ''));
          b.innerHTML = s.icon;
          h('span', '', b).textContent = s.label;
        }
        rec = { el: b, sig };
        btnByKey.set(s.key, rec);
        needMeasure.push(b);
      } else if (rec.sig !== sig) {
        if (s.make) {
          const next = s.make();
          if (rec.el.classList.contains('focus')) next.classList.add('focus');
          if (rec.el.parentNode === buttonsEl) buttonsEl.replaceChild(next, rec.el);
          rec.el = next;
        } else {
          rec.el.innerHTML = s.icon;
          h('span', '', rec.el).textContent = s.label;
        }
        rec.sig = sig;
        needMeasure.push(rec.el);
      }
      if (buttonsEl.children[i] !== rec.el) buttonsEl.insertBefore(rec.el, buttonsEl.children[i] || null);
      buttons.push({ el: rec.el, run: s.run });
    });
    buttonIndex = Math.max(0, Math.min(buttonIndex, buttons.length - 1));
    renderFocus();
    if (needMeasure.length) measureButtons(needMeasure);
    renderRatingGrid(hasRatings, hasRatings && store.get('showRatings', false));
  }

  // Ratings on: every episode's score, at the right of the buttons' row and up
  // from there. Preloaded as soon as the show's episodes are in, so opening it
  // never flashes a loading state. Stays on for the next show too.
  let ratingGrid = null;
  function renderRatingGrid(available, on) {
    if (available && !ratingGrid) ratingGrid = RatingGrid(el, item);
    if (!available && ratingGrid) { ratingGrid.destroy(); ratingGrid = null; }
    const wasOn = el.classList.contains('has-ratings');
    if (on !== wasOn) {
      toggleClass(el, 'has-ratings', on);
      if (title.style.display !== 'none') fitTitle(title, 70, 42);
    }
    if (!ratingGrid) return;
    const top = body.offsetTop + actionsEl.offsetTop;
    // Round buttons open out to show their label: room for that as well. A
    // shared show's owner is at the right of the row, so above it then.
    const grows = document.documentElement.classList.contains('btn-icons') ? 200 : 40;
    ratingGrid.fit({ row: top + actionsEl.offsetHeight, above: top - 24, clear: flagsEl.children.length ? W : body.offsetLeft + buttonsEl.offsetWidth + grows });
    ratingGrid.setOpen(on);
  }

  let btnAnimTimer = 0;
  function animateButtons() {
    clearTimeout(btnAnimTimer);
    buttonsEl.classList.add('animating');
    btnAnimTimer = setTimeout(() => { buttonsEl.classList.remove('animating'); }, 180);
  }

  function measureButtons(list) {
    (list || buttons.map(b => b.el)).forEach(el => {
      const sp = el.querySelector('span');
      if (sp && sp.scrollWidth) sp.style.setProperty('--w', sp.scrollWidth + 'px');
    });
  }

  // The file's selected audio and subtitle streams (as Plex stores them per
  // part), for the chips under the title and the pickers in ⋯.
  function playablePart() {
    if (item.type !== 'movie' && item.type !== 'episode') return null;
    const m = (item.Media || [])[0];
    return (m && (m.Part || [])[0]) || null;
  }
  const streamsOf = (part, type) => ((part && part.Stream) || []).filter(s => s.streamType === type);
  const streamName = s => s.extendedDisplayTitle || s.displayTitle || s.language || 'Track ' + s.index;
  // "English (EAC3 5.1)" rather than "English (EAC3 5.1) — Default".
  const chipName = s => (s.displayTitle || s.language || '').replace(/\s*\([^)]*\)\s*$/, '') + chipCodec(s);
  function chipCodec(s) {
    const m = /\(([^)]*)\)\s*$/.exec(s.displayTitle || '');
    return m ? ' (' + m[1] + ')' : s.codec ? ' (' + s.codec.toUpperCase() + ')' : '';
  }
  function subChipText(sub, subs, acct) {
    if (sub) {
      const name = chipName(sub);
      return isForced(sub) && !/forced/i.test(name) ? name.replace(/\s*(\([^)]*\))$/, ' Forced $1') : name;
    }
    return availableSubtitleLabel(subs, acct);
  }
  function streamChips() {
    const part = playablePart();
    if (!part) return [];
    const subs = streamsOf(part, 3);
    const acct = cachedTrackSettings();
    const { audio: a, sub } = resolveTracks(item, part, acct);
    const out = [];
    if (a) out.push({ icon: icons.audio, text: chipName(a) });
    if (subs.length) out.push({ icon: icons.subtitles, text: subChipText(sub, subs, acct) });
    return out;
  }

  // Picking a track saves it on the server, so the player (and any other
  // Plex app) starts with it; for this episode only, whatever the show's
  // choice. Back (or a pick) returns to ⋯.
  function pickStream(type) {
    const part = playablePart();
    const list = streamsOf(part, type);
    const cur = list.find(s => s.selected);
    const choose = s => () => {
      list.forEach(x => { x.selected = x === s; });
      recordChoice(item);
      const ids = type === 2 ? { audioStreamID: s.id } : { subtitleStreamID: s ? s.id : 0 };
      srv.selectStreams(part.id, ids).then(() => srv.invalidate());
      renderHeader();
    };
    const items = list.map(s => ({ label: streamName(s), on: s === cur, run: choose(s) }));
    if (type === 3) items.unshift({ label: 'Off', on: !cur, run: choose(null) });
    const row = type === 2 || streamsOf(part, 2).length < 2 ? 0 : 1;
    showMenu({ title: type === 2 ? 'Audio' : 'Subtitles', subtitle: item.title, items, onClose: () => backToMore(row) });
  }
  // After a list closes (and its pick has run): ⋯ again, on the row it came from.
  const backToMore = row => setTimeout(() => { if (el.isConnected) moreMenu(row); }, 0);

  function streamItems() {
    const part = playablePart();
    if (!part) return [];
    const out = [];
    const audios = streamsOf(part, 2);
    const subs = streamsOf(part, 3);
    const { audio, sub } = resolveTracks(item, part, cachedTrackSettings());
    if (audios.length > 1 && audio) out.push({ icon: icons.audio, label: 'Audio: ' + chipName(audio), run: () => pickStream(2) });
    if (subs.length) out.push({ icon: icons.subtitles, label: 'Subtitles: ' + (sub ? chipName(sub) : 'Off'), run: () => pickStream(3) });
    return out;
  }

  // A show's audio and subtitles for every episode (those you haven't picked
  // tracks for yourself): its languages, else your Plex account's.
  function showDefault(kind) {
    const a = cachedTrackSettings();
    if (!a) return 'Default';
    if (kind === 'audio') return 'Default (' + tagName(a.defaultAudioLanguage) + ')';
    const lang = tagName(a.defaultSubtitleLanguage);
    return 'Default (' + (a.autoSelectSubtitle === 2 ? lang : a.autoSelectSubtitle === 1 ? lang + ' for other languages' : 'off') + ')';
  }
  function showTrackItems() {
    if (item.type !== 'show') return [];
    const t = showTracks(item);
    const sub = t.subtitle === 'off' ? 'Off' : t.subtitle ? languageName(t.subtitle) : showDefault('subtitles');
    return [
      { icon: icons.audio, label: 'Show audio: ' + (t.audio ? languageName(t.audio) : showDefault('audio')), run: () => pickShowTrack('audio') },
      { icon: icons.subtitles, label: 'Show subtitles: ' + sub, run: () => pickShowTrack('subtitle') },
    ];
  }
  async function pickShowTrack(kind) {
    const row = kind === 'audio' ? 0 : 1;
    const langs = await showLanguages(item).catch(() => ({ audio: [], subtitles: [] }));
    const t = showTracks(item);
    const now = t[kind];
    const list = (kind === 'audio' ? langs.audio : langs.subtitles).slice();
    if (now && now !== 'off' && list.indexOf(now) === -1) list.push(now);
    const set = v => () => { t[kind] = v; setShowTracks(item, t); };
    const items = [{ label: showDefault(kind === 'audio' ? 'audio' : 'subtitles'), on: !now, run: set('') }];
    if (kind === 'subtitle') items.push({ label: 'Off', on: now === 'off', run: set('off') });
    list.forEach(l => items.push({ label: languageName(l), on: now === l, run: set(l) }));
    showMenu({ title: kind === 'audio' ? 'Show audio' : 'Show subtitles', subtitle: 'Every episode, unless you pick others for one', items, onClose: () => backToMore(row) });
  }

  function moreMenu(focus = null) {
    trackSettings().catch(() => {}); // for "Default (English)"
    itemMenu(item, { onPage: true, onChange: load, extra: streamItems().concat(showTrackItems()), focus });
  }

  // Season posters, like the official app; OK opens the season's own page. A
  // single season shows its poster by default, or its episodes directly when
  // Settings → Title pages → Single-season shows is set to Show episodes.
  function renderSeasons() {
    seasonsEl.innerHTML = '';
    seasonRow = null;
    if (!seasons.length || (seasons.length < 2 && !pref('singleSeasonPoster'))) { seasonsEl.style.height = ''; renderFocus(); return; }
    const items = seasons.map(s => Object.assign({}, s, { sub: (s.leafCount || 0) + (s.leafCount === 1 ? ' episode' : ' episodes') }));
    seasonRow = new Row({
      title: 'Seasons', kind: 'poster', caption: true, items,
      onFocus: (s, row) => { seasonIndex = row.index; },
      onSelect: s => router.push(DetailScreen(s)),
    });
    seasonsEl.appendChild(seasonRow.el);
    seasonsEl.style.height = seasonRow.height + 'px'; // rows are absolutely positioned
    seasonRow.focusIndex(seasonIndex);
    renderFocus();
  }

  const hidden = () => !!(spoiler(item) && !revealed && item.summary);
  function revealSummary() {
    revealed = true;
    blurSummary(summaryWrap, summary, false);
    setText(sub, subText()); // its title too
    zone = 'buttons';
    renderButtons(); // More may fit now
  }

  function renderFocus() {
    toggleClass(reveal, 'focus', zone === 'summary');
    buttons.forEach((b, i) => toggleClass(b.el, 'focus', zone === 'buttons' && i === buttonIndex));
    if (seasonRow) seasonRow.setActive(zone === 'seasons');
    if (episodes && episodes.row) episodes.row.setActive(zone === 'episodes');
    if (cast) cast.setActive(zone === 'cast');
    shelves.forEach((sh, i) => sh.row.setActive(zone === 'shelf' + i));
    setTransform(body, 'translateY(' + (-shiftFor(zone)) + 'px)');
    toggleClass(el, 'shifted', zone !== 'buttons' && zone !== 'summary' && !(zone === 'episodes' && item.type === 'episode'));
  }

  // "4K · Dolby Vision · HEVC · MKV · 58.1 Mbps · 7.1 · 61.2 GB", plus the
  // edition, or the file name when the versions' names differ.
  const fileName = m => ((m.Part || [])[0] && (m.Part[0].file || '').split(/[\\/]/).pop()) || '';
  function versionLabel(m, all) {
    const res = m.videoResolution ? (/^\d+$/.test(m.videoResolution) ? m.videoResolution + 'p' : m.videoResolution.toUpperCase()) : '';
    const ch = { 1: 'Mono', 2: 'Stereo', 6: '5.1', 8: '7.1' }[m.audioChannels] || (m.audioChannels ? m.audioChannels + 'ch' : '');
    const video = (((m.Part || [])[0] || {}).Stream || []).find(s => s.streamType === 1) || {};
    const range = video.DOVIPresent ? 'Dolby Vision' : /smpte2084|arib-std-b67/i.test(video.colorTrc || '') ? 'HDR' : '';
    const bytes = (m.Part || []).reduce((n, p) => n + (p.size || 0), 0);
    const size = bytes ? (bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : Math.round(bytes / 1e6) + ' MB') : '';
    const parts = [res, range, (m.videoCodec || '').toUpperCase(), (m.container || '').toUpperCase(), m.bitrate ? (m.bitrate / 1000).toFixed(1) + ' Mbps' : '', ch, size];
    const names = all.map(fileName);
    const extra = edition(item, m) || m.editionTitle || (names.some(n => n !== names[0]) ? fileName(m) : '');
    return parts.filter(Boolean).join('  ·  ') + (extra ? '  —  ' + extra : '');
  }

  // This title's files, then its copies on your other servers: { it, m, i }
  // (it: the title on that server, m: the version, i: its place in it.Media).
  function allVersions() {
    const own = (item.Media || []).map((m, i) => ({ it: item, m, i }));
    if (copiesFor !== item) return own;
    return own.concat(...copies.map(c => c.item.Media.map((m, i) => ({ it: c.item, m, i }))));
  }

  // Resume uses the server/version you last picked for this title, without prompting.
  function resumeTarget(t) {
    const saved = !isShowLike() && store.get('playCopy:' + t.ratingKey, null);
    if (saved) {
      const match = allVersions().find(v => serverOf(v.it).id === saved.srv && v.i === saved.mediaIndex)
        || allVersions().find(v => serverOf(v.it).id === saved.srv);
      if (match) { playItem(match.it, { offset: t.viewOffset, mediaIndex: match.i }); return; }
    }
    playItem(t, { offset: t.viewOffset });
  }

  // A copy elsewhere plays from there; remembers which server/version you picked for Resume.
  function pickVersion(offset = 0) {
    const all = allVersions();
    const multiServer = new Set(all.map(v => serverOf(v.it).id)).size > 1;
    showMenu({
      title: multiServer ? 'Play from' : 'Play version',
      subtitle: offset ? 'Resumes at ' + clock(offset) : '',
      items: all.map(v => {
        const s = serverOf(v.it);
        const srvName = s === session.server ? s.name : (s.owner || s.name);
        return {
          icon: icons.play,
          end: s !== session.server ? serverDot(s) : undefined,
          label: (multiServer ? srvName + '  ·  ' : '') + versionLabel(v.m, v.it.Media),
          run: () => {
            store.set('playCopy:' + item.ratingKey, { srv: s.id, mediaIndex: v.i });
            playItem(v.it, { offset, mediaIndex: v.i });
          },
        };
      }),
      fit: true,
    });
  }

  function lookForCopies() {
    if (item.missing || (item.type !== 'movie' && item.type !== 'episode') || !session.shared.length) return;
    const asked = item;
    otherCopies(asked).then(found => {
      if (!alive || item !== asked) return;
      copies = found;
      copiesFor = asked;
      if (!found.length) return;
      // Watched on another server counts here too, and the place shown is
      // the one in the copy you watched last.
      const last = found.map(c => c.item).filter(c => (c.lastViewedAt || 0) > (item.lastViewedAt || 0))
        .sort((a, b) => b.lastViewedAt - a.lastViewedAt)[0];
      if (last) { item.lastViewedAt = last.lastViewedAt; item.viewOffset = last.viewOffset; }
      found.forEach(c => { if ((c.item.viewCount || 0) > (item.viewCount || 0)) item.viewCount = c.item.viewCount; });
      renderHeader();
      renderButtons();
    });
  }

  function openMore() {
    setText(moreTitle, item.type === 'episode' ? item.grandparentTitle + '  ·  ' + episodeLabel(item) + '  ' + episodeTitle(item, { ignoreSpoiler: revealed }) : item.title);
    setText(moreText, item.summary || '');
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
  }

  function openSeasonSynopsis() {
    if (!seasonInfo || !seasonInfo.summary) return;
    setText(moreTitle, (item.grandparentTitle ? item.grandparentTitle + '  ·  ' : '') + (seasonInfo.title || 'Season ' + (seasonInfo.index || item.parentIndex || '')));
    setText(moreText, seasonInfo.summary);
    moreText.scrollTop = 0;
    more.classList.remove('hidden');
  }

  // Seasons slide up by SHIFT; the rows under them further, by however far
  // below the first row they sit.
  function shiftFor(z) {
    if (z === 'buttons' || z === 'summary') return 0;
    // An episode's strip: only as far up as it takes to show it whole.
    if (z === 'episodes' && item.type === 'episode') return Math.max(0, body.offsetTop + episodesWrap.offsetTop + episodes.row.height - (H - 70));
    const wrap = z === 'episodes' && seasonRow ? episodesWrap : z === 'cast' ? castWrap : z.indexOf('shelf') === 0 ? shelves[+z.slice(5)].wrap : null;
    if (!wrap) return SHIFT;
    const first = [seasonsEl, episodesWrap, castWrap, shelvesEl].find(e => e.offsetParent);
    // Shelves sit inside shelvesEl, so their offsetTop is relative to it.
    const top = wrap.parentNode === shelvesEl ? shelvesEl.offsetTop + wrap.offsetTop : wrap.offsetTop;
    return SHIFT + top - first.offsetTop;
  }

  // Rows under the cast: the item's extras, the collections it's in, and the
  // server's related hubs ("Related Movies"). Built once per item.
  const EXTRA_KINDS = {
    trailer: 'Trailer', behindTheScenes: 'Behind the scenes', deletedScene: 'Deleted scene',
    featurette: 'Featurette', interview: 'Interview', sceneOrSample: 'Scene', short: 'Short',
  };

  function addShelf(title, kind, items, onSelect) {
    if (!items.length) return;
    const wrap = h('div', 'detail-shelf', shelvesEl);
    const row = new Row({ title, kind, caption: kind !== 'review', items, onSelect });
    wrap.appendChild(row.el);
    wrap.style.height = row.height + 'px';
    shelves.push({ row, wrap });
  }

  async function loadRemoteShelves() {
    if (shelvesFor === item.ratingKey || item.type === 'episode') return;
    shelvesFor = item.ratingKey;
    const [simHubs, reviews] = await Promise.all([
      discoverRelated(item).catch(() => []),
      loadReviews().catch(() => []),
    ]);
    if (!alive || shelvesFor !== item.ratingKey) return;
    shelvesEl.innerHTML = '';
    shelves = [];
    const add = (title, items, kind = 'poster', onSelect = it => router.push(DetailScreen(it))) => {
      if (!items || !items.length) return;
      const wrap = h('div', 'detail-shelf', shelvesEl);
      const row = new Row({ title, kind, caption: true, items, onSelect });
      wrap.appendChild(row.el);
      wrap.style.height = row.height + 'px';
      shelves.push({ row, wrap });
    };
    simHubs.forEach(hb => add(hb.title, hb.items));
    if (reviews.length) add('Reviews', reviews, 'review', openReview);
    renderFocus();
  }

  async function loadShelves() {
    if (shelvesFor === item.ratingKey || item.type === 'episode') return;
    shelvesFor = item.ratingKey;
    const server = srv;
    const extras = ((item.Extras && item.Extras.Metadata) || [])
      .map(x => Object.assign({}, x, { sub: EXTRA_KINDS[x.subtype] || '' }));
    const collections = await Promise.all((item.Collection || []).map(c =>
      server.get('/library/sections/' + item.librarySectionID + '/all', { collection: c.id })
        .then(mc => ({ title: c.tag, items: (mc.Metadata || []).filter(m => m.ratingKey !== item.ratingKey) }))
        .catch(() => null)));
    const related = await server.get('/library/metadata/' + item.ratingKey + '/related')
      .then(mc => (mc.Hub || []).filter(hb => hb.Metadata && hb.Metadata.length), () => []);
    const reviews = await loadReviews();
    if (!alive || shelvesFor !== item.ratingKey) return;
    addShelf('Ratings & Reviews', 'review', reviews, openReview);
    addShelf('Extras', 'wide', extras, x => playItem(x, { offset: 0 }));
    collections.filter(Boolean).forEach(c => addShelf(c.title, 'poster', c.items, openFrom));
    related.forEach(hb => addShelf(hb.title, 'poster', hb.Metadata, openFrom));
    renderFocus();
  }

  function openFrom(it) {
    router.push(DetailScreen(it));
  }

  // Cast first, then directors and writers, like the official app.
  function renderCast() {
    const tag = (list, role) => (list || []).map(p => ({
      type: 'person', title: p.tag, sub: role || p.role || '', thumb: p.thumb, tagKey: p.tagKey || p.id,
      filter: p.filter, ratingKey: 'person:' + p.id + ':' + (role || 'actor'),
    }));
    const people = tag(item.Role).concat(tag(item.Director, 'Director'), tag(item.Writer, 'Writer'));
    // None (a missing episode): the row goes until a title with people.
    castWrap.style.display = people.length ? '' : 'none';
    if (!people.length) { if (zone === 'cast') zone = 'buttons'; return; }
    warmDiscover();
    if (!cast) {
      cast = new Row({ title: 'Cast & Crew', kind: 'person', caption: true, items: people, onSelect: openPerson });
      castWrap.appendChild(cast.el);
      castWrap.style.height = cast.height + 'px'; // rows are absolutely positioned
    } else {
      cast.setItems(people);
    }
  }

  // The episodes row (single-season shows). With several seasons only the
  // list is kept, for what Play starts.
  // Settings → Hide watched → Everywhere: a show's episode row without the
  // watched ones (episodes.all keeps them, for what's missing).
  const unseen = eps => (hidesWatched() ? eps.filter(e => !isWatched(e)) : eps);

  async function loadEpisodes(season) {
    const kids = await srv.children(season.ratingKey);
    if (!alive) return;
    if (seasonRow) { episodes = { row: null, items: kids, all: kids }; return; }
    const shownKids = unseen(kids);
    if (!episodes) {
      const row = new Row({
        kind: 'episode', caption: true, items: shownKids,
        onSelect: selectEpisode, // Settings → Home → Episode action
      });
      episodesWrap.appendChild(row.el);
      episodes = { row, items: shownKids, all: kids };
    } else {
      episodes.items = shownKids;
      episodes.all = kids;
      episodes.row.setItems(shownKids);
    }
    // Land on the first unwatched episode.
    const next = shownKids.findIndex(k => !k.viewCount || k.viewOffset);
    episodes.row.focusIndex(next >= 0 ? next : 0);
    renderFocus();
    // Episodes all showing the same picture get Discover's stills.
    fixStills(kids, season).then(fixed => {
      if (!fixed || !alive || !episodes || !episodes.row) return;
      const cur = episodes.row.current();
      episodes.all = fixed;
      episodes.items = merged(unseen(fixed), episodes.items.filter(e => e.missing));
      episodes.row.setItems(episodes.items, cur && cur.ratingKey);
    }, () => {});
  }

  // Settings → Appearance → Missing seasons and episodes: aired seasons the
  // library hasn't, greyed among the seasons; with one season, its missing
  // episodes in the episode row. After the page shows.
  async function loadGaps() {
    const show = item;
    const real = seasons.filter(s => !s.missing);
    const ms = await missingIn(show, real).catch(() => []);
    let me = [];
    if (!ms.length && real.length === 1 && episodes) me = await missingIn(real[0], (episodes.all || episodes.items).filter(e => !e.missing)).catch(() => []);
    if (!alive || item !== show) return;
    if (ms.length) {
      const at = seasons[seasonIndex] && seasons[seasonIndex].ratingKey;
      seasons = merged(real, ms);
      seasonIndex = Math.max(0, seasons.findIndex(s => s.ratingKey === at));
      // A one-season show that gained seasons swaps its episode row for Seasons.
      if (episodes && episodes.row) {
        episodesWrap.innerHTML = '';
        episodes = { row: null, items: episodes.items };
        if (zone === 'episodes') zone = 'seasons';
      }
      renderSeasons();
    } else if (me.length && episodes && episodes.row) {
      const cur = episodes.row.current();
      episodes.items = merged(unseen((episodes.all || episodes.items).filter(e => !e.missing)), me);
      episodes.row.setItems(episodes.items, cur && cur.ratingKey);
    }
    if (ms.length || me.length) renderButtons(); // Request
  }

  // An episode's page: the rest of its season as a row under the buttons,
  // like the official app. Moving along it shows that episode above; OK
  // plays it.
  let stripTimer = 0;
  // The season an episode is in, as far as the episode tells: enough for
  // its siblings and Discover's missing ones.
  function seasonOf(ep) {
    return ep.missingSeason || {
      type: 'season', ratingKey: ep.parentRatingKey, $srv: ep.$srv, guid: ep.parentGuid, parentGuid: ep.grandparentGuid, index: ep.parentIndex,
      parentTitle: ep.grandparentTitle, parentRatingKey: ep.grandparentRatingKey, parentArt: ep.grandparentArt,
      parentThumb: ep.grandparentThumb, parentTheme: ep.grandparentTheme, UltraBlurColors: ep.UltraBlurColors,
    };
  }

  async function loadSiblings(preloaded) {
    const season = seasonOf(item);
    let kids = preloaded || (season.missing || !season.ratingKey ? [] : await srv.children(season.ratingKey));
    // A missing season has only Discover's episodes: wait for them.
    if (!kids.length) kids = await missingIn(season, []).catch(() => []);
    if (!alive || item.type !== 'episode') return;
    showSiblings(kids);
    if (season.missing || !season.ratingKey) return;
    // Missing episodes, and Discover's stills for episodes sharing one picture.
    const [gaps, fixed] = await Promise.all([missingIn(season, kids).catch(() => []), fixStills(kids, season).catch(() => null)]);
    if (alive && (gaps.length || fixed) && item.type === 'episode') showSiblings(merged(fixed || kids, gaps));
  }

  let seasonInfoAsked = null;
  function loadSeasonInfo(key) {
    if (!key || seasonInfoAsked === key) return;
    seasonInfoAsked = key;
    srv.metadata(key).then(s => {
      if (!alive || !s || item.type !== 'episode') return;
      seasonInfo = s;
      if (s.summary) renderButtons();
    }).catch(() => {});
  }

  function showSiblings(all) {
    // Settings → Hide watched → Everywhere: without the watched ones, but
    // always the one opened (from Continue Watching, say).
    const kids = hidesWatched() ? all.filter(k => !isWatched(k) || k.ratingKey === item.ratingKey) : all;
    const at = Math.max(0, kids.findIndex(k => k.ratingKey === item.ratingKey));
    if (!episodes) {
      const row = new Row({
        kind: 'episode', size: { w: 320, h: 180 }, caption: true, items: kids,
        onFocus: ep => {
          clearTimeout(stripTimer);
          if (!ep || ep.ratingKey === item.ratingKey) return;
          stripTimer = setTimeout(() => switchEpisode(ep), 350);
        },
        // OK on a missing one asks Seerr for it.
        onSelect: ep => { if (!ep.missing) playItem(ep, { offset: ep.viewOffset || 0 }); else if (seerrEnabled()) openRequest(ep, refreshRequest); },
      });
      episodesWrap.appendChild(row.el);
      episodes = { row, items: kids };
      row.focusIndex(at);
    } else {
      episodes.items = kids;
      episodes.row.setItems(kids, item.ratingKey);
    }
    renderFocus();
  }

  async function switchEpisode(ep) {
    const full = ep.missing ? ep : await srv.metadata(ep.ratingKey, { extras: true }).catch(() => null);
    if (!alive || !full || !episodes || episodes.row.current() !== ep) return;
    item = full;
    revealed = false;
    lookForCopies();
    renderHeader();
    renderCast();
    renderButtons();
  }

  async function load() {
    try {
      let preloadedKids = null;
      if (item.type === 'season' && !autoplay) {
        const s = item;
        seasonInfo = s;
        let kids = s.missing || !s.ratingKey ? [] : await srv.children(s.ratingKey);
        if (!kids.length) kids = await missingIn(s, []).catch(() => []);
        if (!alive) return;
        const shownKids = hidesWatched() ? kids.filter(e => !isWatched(e)) : kids;
        const pool = shownKids.length ? shownKids : kids;
        const pick = pool.find(e => e.viewOffset) || pool.find(e => !e.viewCount) || pool[0];
        if (pick) {
          item = pick;
          preloadedKids = kids;
          if (!s.summary && !s.missing && s.ratingKey) loadSeasonInfo(s.ratingKey);
        } else {
          renderHeader();
          setText(summary, 'No episodes found.');
          renderButtons();
          revealPage();
          return;
        }
      }
      if (item.missing && !item.remote) {
        // An episode that isn't in the library: what Discover says, its
        // season's other episodes, and the way to the show.
        renderHeader();
        renderCast();
        renderButtons();
        revealPage();
        await loadSiblings(preloadedKids);
        renderButtons();
        return;
      }
      let key = item.ratingKey;
      let preferSeason = null;
      if (item.type === 'season') { preferSeason = item.ratingKey; key = item.parentRatingKey; }
      // Start plex.tv details early if initial already has a guid; after full
      // metadata lands, wait on loadDetails(full) (which reuses the same
      // in-flight promise if started early, or starts it now if initial lacked guid).
      loadDetails(item).catch(() => null);
      const full = item.remote
        ? await discoverMetadata(discoverId(item) || String(item.ratingKey || '').replace(/^discover:/, ''))
        : await srv.metadata(key, { extras: true });
      if (!alive) return;
      if (!full) { setText(summary, 'Couldn\'t load details.'); revealPage(); return; }
      item = full;
      const detailsP = loadDetails(item).catch(() => null);
      lookForCopies();
      if (visible) playTheme(item);
      renderHeader();
      renderCast();
      renderButtons();
      const logoP = new Promise(done => {
        if (logo.src && !logo.complete) {
          logo.addEventListener('load', done, { once: true });
          logo.addEventListener('error', done, { once: true });
        } else {
          done();
        }
      });
      Promise.all([logoP, detailsP]).then(() => {
        if (!alive) return;
        renderAdvisory();
        renderButtons();
        revealPage();
      });
      loadActivity();
      // Extras, collections and related rows after the page has painted.
      setTimeout(() => {
        if (!alive) return;
        if (item.remote) loadRemoteShelves().catch(e => error('remote shelves failed', e));
        else loadShelves().catch(e => error('detail shelves failed', e));
      }, 400);
      const wlId = item.type !== 'episode' && discoverId(item);
      if (wlId && watchlisted == null) onWatchlist(wlId).then(on => { watchlisted = on; if (alive) renderButtons(); }, () => {});
      if (isShowLike() && !item.remote) {
        seasons = (await srv.children(item.ratingKey)).filter(s => s.type === 'season');
        // Specials (season 0) after the last season rather than before the first.
        seasons = seasons.filter(s => s.index > 0).concat(seasons.filter(s => !(s.index > 0)));
        if (!alive) return;
        const deckSeason = item.onDeck ? seasons.findIndex(s => s.ratingKey === item.onDeck.parentRatingKey) : -1;
        const pref = preferSeason ? seasons.findIndex(s => s.ratingKey === preferSeason) : -1;
        const firstReal = Math.max(0, seasons.findIndex(s => s.index > 0)); // skip Specials
        seasonIndex = pref >= 0 ? pref : (deckSeason >= 0 ? deckSeason : firstReal);
        renderSeasons();
        if (seasons[seasonIndex]) await loadEpisodes(seasons[seasonIndex]);
        loadGaps().catch(e => error('missing seasons failed', e));
      }
      if (item.type === 'episode' && item.parentRatingKey) {
        if (!seasonInfo || (!seasonInfo.summary && !seasonInfo.missing)) loadSeasonInfo(item.parentRatingKey);
        await loadSiblings(preloadedKids);
      }
      renderButtons();
      if (autoplay) {
        autoplay = false;
        const t = target();
        if (t) playItem(t, { offset: t.viewOffset || 0 });
      }
    } catch (e) {
      error('detail load failed', e);
      setText(summary, 'Couldn\'t load details.');
      revealPage();
    }
  }

  if (item.type !== 'season') {
    if (item.title) renderHeader();
    renderButtons();
  }
  load();

  // Changed on the server (new artwork, a fixed match, edited details): the
  // page loads again, now or when it's next shown.
  let stale = false;
  const unwatchTitles = onTitleChange(ids => {
    const mine = [item.ratingKey, item.grandparentRatingKey, item.parentRatingKey].concat(seasons.map(s => s.ratingKey))
      .some(k => k != null && ids.has(String(k)));
    if (!mine || item.missing) return;
    if (visible) { srv.invalidate(); load(); } else stale = true;
  });

  function moveZone(dir) {
    const order = ['buttons'];
    if (seasonRow) order.push('seasons');
    if (episodes && episodes.row) order.push('episodes');
    if (cast && castWrap.style.display !== 'none') order.push('cast');
    shelves.forEach((sh, i) => order.push('shelf' + i));
    const i = order.indexOf(zone) + dir;
    if (i < 0 || i >= order.length) return false;
    zone = order[i];
    renderFocus();
    return true;
  }

  return {
    el,
    name: 'detail',
    get ratingKey() { return item.ratingKey; },
    onShow() {
      visible = true;
      if (item.ratingKey && (item.theme || item.grandparentTheme || shown)) playTheme(item);
      ambience.restore();
      if (title.style.display !== 'none') fitTitle(title, 70, 42);
      measureButtons();
      // Back from the player (maybe via a season page): refresh resume
      // points and watched state.
      if (shown && router.pushCount('player') !== plays) {
        srv.invalidate();
        load();
      } else if (shown) {
        renderHeader();
      }
      plays = router.pushCount('player');
      shown = true;
      if (stale) { stale = false; srv.invalidate(); load(); }
    },
    onKey(action) {
      if (!more.classList.contains('hidden')) {
        if (action === 'up' || action === 'down') moreText.scrollTop += action === 'down' ? 156 : -156;
        if (action === 'back' || action === 'enter') more.classList.add('hidden');
        return true;
      }
      if (action === 'menu') {
        if (zone === 'episodes') itemMenu(episodes.row.current(), { onChange: load });
        else if (zone === 'seasons') itemMenu(seasons[seasonIndex], { onChange: load });
        else if (zone.indexOf('shelf') === 0) itemMenu(shelves[+zone.slice(5)].row.current());
        else if (zone === 'buttons') itemMenu(item, { onPage: true, onChange: load });
        return true;
      }
      // Reveal summary sits above the buttons while the summary is hidden.
      if (zone === 'summary') {
        if (action === 'enter') { revealSummary(); return true; }
        if (action === 'down') { zone = 'buttons'; renderFocus(); return true; }
        if (action === 'up') return false;
        if (action === 'back') { zone = 'buttons'; renderFocus(); return true; }
        return true;
      }
      if (action === 'up' && zone === 'buttons' && hidden()) { zone = 'summary'; renderFocus(); return true; }
      if (action === 'up') return moveZone(-1);
      if (action === 'down') { moveZone(1); return true; }
      if (action === 'play' || action === 'playpause') {
        const t = zone === 'episodes' ? episodes.row.current() : target();
        if (t && !t.missing) playItem(t, { offset: t.viewOffset || 0 });
        return true;
      }
      if (zone === 'buttons') {
        if (action === 'left' || action === 'right') {
          if (action === 'left' && buttonIndex === 0) return false;
          const next = Math.max(0, Math.min(buttons.length - 1, buttonIndex + (action === 'right' ? 1 : -1)));
          if (next !== buttonIndex) { buttonIndex = next; animateButtons(); renderFocus(); }
          return true;
        }
        if (action === 'enter' && buttons[buttonIndex]) { buttons[buttonIndex].run(); return true; }
      } else if (zone === 'seasons') {
        if (action === 'left') return seasonRow.move(-1);
        if (action === 'right') { seasonRow.move(1); return true; }
        if (action === 'enter') { seasonRow.select(); return true; }
      } else if (zone === 'episodes') {
        if (action === 'left') return episodes.row.move(-1);
        if (action === 'right') { episodes.row.move(1); return true; }
        if (action === 'enter') { episodes.row.select(); return true; }
        if (action === 'info') { router.push(DetailScreen(episodes.row.current())); return true; }
      } else if (zone.indexOf('shelf') === 0) {
        const row = shelves[+zone.slice(5)].row;
        if (action === 'left') return row.move(-1);
        if (action === 'right') { row.move(1); return true; }
        if (action === 'enter') { row.select(); return true; }
      } else if (zone === 'cast') {
        if (action === 'left') return cast.move(-1);
        if (action === 'right') { cast.move(1); return true; }
        if (action === 'enter') { cast.select(); return true; }
      }
      if (action === 'back' && zone !== 'buttons') { zone = 'buttons'; renderFocus(); return true; }
      return false;
    },
    onHide() { visible = false; leaveTheme(); },
    destroy() { alive = false; if (ratingGrid) ratingGrid.destroy(); pageClock.stop(); unwatchTitles(); },
  };
}
