# Continuing work on Velox

A note for picking this up in a new session or on another computer. The code is in
git, so the history is in `git log`. This file covers where things stand, the setup,
and what still needs a TV.

## Where things stand (4 December 2026)

- **Version:** 1.5.0 in `app/config.xml` and `app/js/config.js`, released on GitHub
  on 4 December with everything up to then (Seerr requests and the other Apple TV
  ports). It was tested on the S85F (Tizen 10) only; the user will try it on the 2021
  Frame (Tizen 6) later, and any fixes for that go out as 1.5.1.
- **The TV:** the user moved. The TV in use now is a 2025 Samsung S85F with Tizen 10
  (Chrome 130) at 192.168.1.188; this Mac is 192.168.1.99. The 2021 Frame (Tizen 6,
  Chrome 76) is at the old site: nothing from 4 December has run on it.
  `docs/TESTING.md` section 7 is the list to run there, speed first.
- **On the S85F now:** a dev build with everything up to `5944be4`, and Seerr's API
  key set in Settings (for testing; see Requests below).

## What was built on 4 December

The README's "Everything it does" covers each in full.

- **Ported from Apple TV:** missing seasons and episodes, audio and subtitles by
  library, editions, A–Z rail, Velox rows, Insights, owner tools (poster, background,
  episode order, delete), live updates, activity and review comments, library tabs and
  Recommended, Settings as on Apple TV (with the subtitle preview), hide watched,
  collection groups, library sorts, the way Home, original title, cinema trailers,
  rows stepping as Plex's app, trailers on Home, posters retried.
- **Requests through Seerr** (`js/plex/seerr.js`, `js/ui/request.js`,
  `js/screens/requesttitle.js`): Settings → Library → Requests (Seerr). Seerr is at
  `http://seerr.bigband`, Sonarr at `http://sonarr.bigband` (Nginx at 10.13.37.20 over
  the VPN; this site's UniFi gateway has A records for the .bigband names). The TV
  never sends Seerr's cookie back (file:// is cross-site to it), so after `/auth/plex`
  calls go with the API key and `X-API-User: <the person's Seerr id>`; Seerr accepts
  that (checked). The key was read with the user's say-so for testing; don't print it.
- **Search:** Recent searches with Clear history; Seerr's "Not in your library" row.
- **Player:** Cast when paused (off by default).
- **Remote:** a held arrow moves five tiles in rows and three rows in grids after 1.2 s
  (`input.js` `holdJump`).
- **Home bar (Smart Hub Preview):** pick up to five of Home's rows; the service
  (`app/service/service.js`) keeps a recipe and refreshes Plex's rows itself when the
  TV starts it. Checked by starting the service by hand. **Open:** whether the S85F
  starts it by itself when Velox is focused in the home bar; on 4 December it seemed
  to launch Velox instead (the user wasn't sure). If it never does, the refresh code is
  unused there.
- **Fixes:** an empty Collections tab (message, focus on New smart collection, no
  flash); grids no longer throw "Cannot access 'grid' before initialization".
- **Defaults:** focus style Pop, row focus follows to the middle.

## Installing on the S85F (Tizen 10)

macOS blocks `apps2samsung-cli` and Homebrew node from the LAN, so installs go through
a Python relay (Python is allowed):

```sh
python3 -u relay.py 192.168.1.188 8001 8002 26101 &   # 127.0.0.1:<port> → the TV
./scripts/deploy.sh --dev --bundle --build-only
# .env's DEV_HOST is the old site's (10.13.37.35:8790): point the build at this Mac
grep -rl "10.13.37.35:8790" build/app | xargs sed -i '' 's/10\.13\.37\.35:8790/192.168.1.99:8790/g'
(cd build/app && rm -f ../velox.wgt && zip -qr -X ../velox.wgt . -x '.*')
~/Downloads/apps2samsung-cli install build/velox.wgt --tv 127.0.0.1 --local-ip 192.168.1.99 --launch --yes --no-browser
node tools/devserver.mjs   # logs in build/tv.log; tools/tveval.sh runs JS on the TV
```

`relay.py` is a small TCP relay (one listener per port, piping both ways); recreate
it if the scratchpad was cleared. Dev builds expose `__ss` (router, session, nav,
seerr, setPref). Setting `__ss.muteTimeline = true` skips Plex progress and Seerr and
Sonarr requests; it lasts until the app restarts.

## Next, for the user to choose

- Try section 7 of `docs/TESTING.md` on the Frame, then release 1.5.0.
- Not ported from Apple TV yet: TMDB actor photos, the Falling sand and Waves
  screensavers, original titles in Latin letters, find subtitles from the player.
  Similar stories, Who's on screen, Song playing and the HEVC bridge need Apple's
  frameworks.
- Not on either app yet: Approve and Decline for others' requests, a Coming soon row
  from Sonarr and Radarr, Tautulli in Insights, season recap.

## Set up the new computer

You need:
- Node.js 18 or newer
- Python 3 (`python3 -m http.server`; Pillow too if you want `tools/browser/sheet.py`)
- Chrome

Build and install on the TV exactly as in the README's Install section.

### Run the app in a desktop browser

The app runs straight from `app/` in Chrome, with no build step.

1. **Serve the folder:**

   ```sh
   cd app && python3 -m http.server 8080 --bind 0.0.0.0
   ```

2. **Start a Chrome you can control from scripts** (Windows example; any Chrome works):

   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --remote-debugging-port=9222 --user-data-dir=%LOCALAPPDATA%\chrome-cdp
   ```

3. **Open the app:** go to `http://localhost:8080/index.html` in that Chrome.
4. **Sign in:** enter the code at plex.tv/link. Sign-in and settings live in that
   browser profile, so a new computer has to sign in again.
5. **Use the keyboard as the remote:**
   - Arrow keys move.
   - Enter is OK.
   - Escape or Backspace is Back.

The window is scaled to fit; a 16:9 window (F11) looks most like the TV.

### Drive it from scripts (`tools/browser/`)

- **`cdp.mjs`** talks to that Chrome:
  - `open <url>` opens the app at 1920×1080.
  - `shot <file.png>` takes a screenshot.
  - `eval '<js>'` runs JavaScript in the page.
  - `keys ArrowDown,Enter,...` sends key presses.

  `CDP_PORT` picks the port. Under WSL, run it with Windows `node.exe`: the
  debugging port is only reachable from Windows.
- **Background tabs don't animate:** Chrome throttles a tab that's in the background
  or minimised. Its timers slow to about once a second and transitions don't run, so
  `keys` waits about a second between presses. To see animations, use a headless
  Chrome, which always draws frames:

  ```
  chrome.exe --headless=new --remote-debugging-port=9333 --user-data-dir=C:\Temp\velox-headless about:blank
  ```

  Then copy the app's `ss.*` localStorage keys from the signed-in tab, skipping
  `ss.homeCache`, which is too big to pass. With those in place:
  - `rec.mjs` records frames while pressing keys.
  - `sheet.py` lays them out on one image.

  The copied keys include your Plex token, so delete the copy afterwards.
- **Don't play anything by accident:**
  - Check what has focus before sending Enter.
  - Trailers (Extras) play from Plex's CDN and don't touch watch history.
- **Changing settings while testing:**
  - The app reads settings through `import('/js/util/prefs.js')` and saves them in
    localStorage as `ss.pref:<name>`.
  - Change one with `setPref(name, value)`; `setPref(name, undefined)` restores the
    default.
  - Note what a setting was before changing it, so you can put it back.
- **Before committing:** check the bundle still builds for the TV's Chrome 76:

  ```sh
  cd app && npx esbuild@0.24.0 js/main.js --bundle --format=iife --target=chrome76 --outfile=/tmp/velox-check.js
  ```

  Tizen 6.0's Chrome 76 doesn't support `:has()`, `aspect-ratio`, `gap` on flex,
  `inset`, or large `filter: blur()` layers.

## Checked on the TV

All checked on the TV in November 2026, with fixes where something was wrong:

- **Interface size below 100%:** the TV's browser shrinks any page wider than the
  screen by itself, and the app read that as its window size. `fitWindow()` now uses the
  TV's fixed 1920×1080. Smaller sizes run as fast as 100%.
- **Focus styles:** Magnify was down to about 10 fps in grids. Its veils (one graphics
  layer per tile) and the neighbours growing were the cost; now the veil is drawn into the
  poster's layer and only the focused poster grows in grids (about 40 fps). Pop is as
  cheap as Border.
- **Anything wider than the screen shrinks the whole page:** overlays (Fix match, menus)
  now clip to the screen, and dev builds log `page shrunk to …` with what sticks out.
- **Display, versions, Stereo, sleep timer, chapter markers, typing, Plex Home,
  startup logo:** all work. Backspace on the TV's keyboard used to leave a text box; it
  now deletes.
- **Embedded text subtitles** (SRT inside an MKV) used to be burned in when Plex
  converts the file, so the server re-encoded the video. Now the transcode asks for
  the subtitle as text (`textSubtitles` in `transcodeUrl`) and the player reads it from
  `/video/:/transcode/universal/subtitles`: one ASS response held open for the
  whole playback, which advances only as video segments are fetched. The video
  is copied. `/library/streams/<id>` answers 501 for embedded tracks. Checked
  against the server from the browser; not yet watched on the TV.

## To check on the TV

Everything built after 1.3.1 has a checklist to run on the TV: **`docs/TESTING.md`**.
Section 7 is the 4 December work, checked on the S85F and still to try on the Frame.

## Testing on the TV without seeing it

A dev build talks to `tools/devserver.mjs` on the computer (port 8790; the TV's
Developer Mode host IP must be the computer's). `tools/tveval.sh '<js>'` runs code on
the TV, `curl 'localhost:8790/send?keys=down,enter'` presses keys, and `__bench([...])`
measures frame rates while it does. Set `__ss.muteTimeline = true` before starting
playback in a test so it doesn't touch watch history.

## Open ideas

- Screenshots of the new features for the README and the release notes: Requests and
  the Seerr title page, Insights, Settings, library tabs, cast when paused.
- BAFTAs and Golden Globes: plex.tv only lists Oscars, and Wikidata misses most of
  them (it files acting awards under the actors).
- Next release (1.5.0), once `docs/TESTING.md` has been run on the TV:
  1. Build `velox.wgt` (README → Install, step 3).
  2. Tag it and publish a GitHub release.
