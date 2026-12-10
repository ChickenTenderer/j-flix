<p align="center">
  <img src="app/icon.png" alt="J-FLIX" width="117">
</p>

<h1 align="center">J-FLIX</h1>

<p align="center">
  <b>A fast, deeply customisable Plex app for Samsung TVs — built for Tizen 6.0 and newer.</b><br>
  Opens in about a second. Direct-plays your media. Brings Music, Insights, live Settings previews, and a clean, responsive UI to your TV.
</p>

J-FLIX is a Plex client for Samsung smart TVs (2020 and newer, including Tizen 6.0) built on [Velox](https://github.com/SuperDOS/velox), which in turn was built on [SamSUCKS](https://github.com/rfaile313/samsucks) by rfaile313.

It connects straight to your own Plex Media Server — your libraries, users, watch history, playlists, and collections — but replaces the sluggish official app with something that feels instant, looks sharp from across the room, and gives you features you won't find in the official Plex app, Velox, or SamSUCKS.
<img width="1172" height="656" alt="image" src="https://github.com/user-attachments/assets/c70aa9f4-42a4-4092-bbf9-812ebd0a54e0" />

---

## What sets J-FLIX apart

### Insights & Diary — your watch history, properly surfaced
Most TV apps bury your watch history. J-FLIX turns it into a full **Insights** experience right on the TV:
- Explore your stats over any time period, with breakdowns of what you actually watch and listen to.
- Open your **Diary** to browse a chronological log of **films, TV episodes, and music tracks** — complete with dates, posters, and direct links back to each title.
- Jump seamlessly between Home, Libraries, Insights, Explore, and Watchlist using the unified top bar.
  
<img width="1757" height="977" alt="image" src="https://github.com/user-attachments/assets/540dc6ba-741e-4c15-912e-185b8f4a610e" />

### Full Music support
Play your Plex music libraries right on your TV without leaving J-FLIX:
- Browse **artists, albums, and tracks** with square artwork, album grids, and track lists.
- A dedicated **music player** that direct-plays your audio files first and automatically falls back to Plex audio transcoding if a codec isn't natively supported on the TV.
<img width="1749" height="972" alt="image" src="https://github.com/user-attachments/assets/cf7a4001-6589-4fd2-bae8-fb366fb10d87" />

### Settings you actually understand — with live previews
TV settings menus are usually a wall of guesswork. In J-FLIX, **Settings** is genuinely informative:
- **Live mini-previews** sit right beside the options in the left pane, showing your real library artwork, themes, focus styles, badges, ratings, and screensaver scenes as you highlight them.
- Every option includes a plain, one-line explanation of what it does — no codec jargon or cryptic toggles.
<img width="1733" height="963" alt="image" src="https://github.com/user-attachments/assets/738eb1a1-5812-46c3-a83f-f0b3249b553e" />

### Fast playback, instant subtitles, and built-in subtitle downloads
- **Starts fast and plays files as they are:** MKV, MP4, and AVI (H.264 / HEVC, up to 4K) direct-play on the TV's own hardware. Plex only converts what the TV can't handle (like DTS audio), leaving the video untouched.
- **Quick subtitle switching & downloads:** Change audio tracks and subtitles on the fly during playback, adjust subtitle appearance and sync, or **search and download missing subtitles** right from the player without touching a computer.
- **Rewind subtitles:** Watching with subtitles off? Rewind a few seconds and J-FLIX temporarily turns them on until you're back where you were.
<img width="1747" height="974" alt="image" src="https://github.com/user-attachments/assets/7497a008-81ba-401e-89d9-1e7b0518ad00" />

### Clean, smooth, and deeply customisable UI
- **Built for speed:** Opens in about a second, responds on the keypress (with low-latency navigation sounds), skips off-screen rows, and uses compositor-only animations so scrolling stays smooth even on older TVs.
- **Make it yours:** Per-user top bar and Home rows, pinned collections or playlists right next to your libraries, themes and accent colours, focus styles (ring, magnify, pop), adjustable text size, watched-badge styles, Home trailers (on, muted, or off), and hero carousel filters.
- **Smart rows you control:** Toggle individual rows like *Top 10 this week*, *Because you watched*, *Moods*, *Film series*, *Recently aired*, and *Airing soon*.
- **Shuffle anything:** Hit Shuffle on Home for unwatched movies, all movies, unwatched or all TV shows, or a mix of everything.

### All the ratings, in the order you want
Show as many or as few ratings as you care about — and **reorder or hide** them to match your taste:
- **Rotten Tomatoes** (critics and audience), **IMDb**, **TMDb**, and **Oscars**.
- **Common Sense Media** age advisories on detail pages, plus critic and Plex user reviews.
- Switch between colour or monochrome rating logos.

### Screensavers worth leaving on
Turn your TV into a showcase when idle:
- **Backdrops, posters, or personal photo libraries** — as a slow, clean slideshow (with a gentle delay before captions fade in) or a cross-fading collage.
- **Animated scenes** including Aurora, Nebula, Silk, Fireflies (with a night sky matched to your region), Lava, Waves, Pool, Black Hole, Pipes, Starfield, Beziers, plus the classic bouncing DVD and J-FLIX logo savers.
<img width="1739" height="969" alt="image" src="https://github.com/user-attachments/assets/944f2746-ed99-41cb-a12c-b6607b409f14" />

### Built for Tizen 6.0 (and newer)
Older Samsung TVs running **Tizen 6.0 (Chromium 76)** block ES modules over `file://` and struggle with heavy web apps. J-FLIX ships as a single bundled `.wgt` package targeting `chrome76`, so it installs cleanly and runs smoothly on 2020–2021 models as well as newer Tizen 6.5, 7, and 8 TVs.

<img width="600" height="600" alt="image" src="https://github.com/user-attachments/assets/1efaa344-82e5-48f0-bd4b-b09d4040d560" />

---

## Install

### What you need
- A Samsung TV from **2020 or newer** (Tizen 6.0+).
- A Mac, Linux, or Windows computer on the same network.
- A Plex Media Server reachable from the TV (TCP `32400`).

### 1. Turn on Developer Mode on the TV
1. Press **Home** and open **Apps**.
2. Type **1 2 3 4 5** on the remote (use the **123** button if your remote has no number pad).
3. Set **Developer mode** to **On** and enter your computer's IP address.
4. Restart the TV (hold the **Power** button until it reboots).

### 2. Download the `.wgt` release
Download the latest `j-flix-<version>.wgt` from the [GitHub Releases](https://github.com/ChickenTenderer/j-flix/releases/latest) page.

*(Or build it yourself with Node.js 18+, `git`, and `zip`:)*

```sh
git clone https://github.com/ChickenTenderer/j-flix.git
cd j-flix
cp .env.example .env
./scripts/deploy.sh --bundle --build-only
(cd build/app && rm -f ../j-flix.wgt && zip -qr -X ../j-flix.wgt . -x '.*')
```

### 3. Install on the TV with Apps2Samsung
Download `apps2samsung-cli` from [Apps2Samsung Releases](https://github.com/Apps2Samsung/Apps2Samsung/releases) (on macOS, unblock once with `xattr -d com.apple.quarantine apps2samsung-cli`), then run:

```sh
./apps2samsung-cli scan                                             # find your TV's IP
./apps2samsung-cli install j-flix-1.1.1.wgt --tv <tv-ip> --launch
```

On Tizen 7+, Apps2Samsung will prompt you to sign in with a Samsung account to sign the package.

### 4. Sign in to Plex
Open J-FLIX on the TV and go to **[plex.tv/link](https://plex.tv/link)** to enter the code shown on screen (or scan the QR code).

- **Updating:** Install the newer `.wgt` right over the existing app — your sign-in and settings are preserved.
- **Uninstalling:** `./apps2samsung-cli uninstall JFlixApp01.jflix --tv <tv-ip>`

<details>
<summary><b>Installing with Samsung's Tizen Studio instead</b></summary>

Run `./scripts/setup.sh` once to install Samsung's CLI tools, locate your TV, create a signing certificate, and write `.env`. Then run `./scripts/deploy.sh --bundle` to build, sign, install, and launch in one command.
</details>

---

## Remote controls

| Remote | Action |
| --- | --- |
| **Arrows / OK** | Navigate / select |
| **▲ from top of a screen** | Jump to the top navigation bar (Home, Libraries, Insights, Explore, Watchlist, Settings) |
| **Play / Pause** | Play focused item, or pause / resume playback |
| **Hold OK on a tile** | Item menu (resume, restart, mark watched/unwatched, rate, fix match, file info, Watchlist, Request, Recap) |
| **Hold an arrow** | Fast-scroll rows and grids |
| **Back** | Go back (during playback, first press hides the controls) |
| **◀ / ▶ while watching** | Seek (hold to seek faster) |
| **▼ while watching** | Playback controls: Chapters, Audio & Subtitles (including search/download), Options (quality, stream info, subtitle look & sync) |
| **CH ▲ / CH ▼** | Next/previous chapter while watching; jump by letter in libraries |
| **OK during intro / credits** | Skip intro or credits |

---

## Credits

J-FLIX is built on [Velox](https://github.com/SuperDOS/velox), which was built on [SamSUCKS](https://github.com/rfaile313/samsucks) by rfaile313 (itself inspired by [plx-native](https://github.com/GLinnik21/plx-native)).

Headings use [Open Sans](https://fonts.google.com/specimen/Open+Sans) and body text uses [Inter](https://rsms.me/inter/) (SIL Open Font License). QR codes use [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT). Rating logos belong to Rotten Tomatoes, IMDb, and TMDb; the DVD Video logo belongs to DVD Format/Logo Licensing Corporation; Plex and the Plex logo belong to Plex, Inc.

J-FLIX is an independent project and is not affiliated with Plex or Samsung.

## License

Released under the [GNU General Public License v3.0](LICENSE).
