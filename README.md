<p align="center">
  <img src="app/icon.png" alt="J-FLIX" width="117">
</p>

<h1 align="center">J-FLIX</h1>

<p align="center">
  <b>A fast Plex client for Samsung TVs running Tizen 6.0 and newer.</b><br>
  Opens in about a second, direct-plays your files, and fixes the annoying parts of watching Plex on a Samsung TV.
</p>

J-FLIX is built on [Velox](https://github.com/SuperDOS/velox), which was built on [SamSUCKS](https://github.com/rfaile313/samsucks) by rfaile313. It talks directly to your own Plex Media Server, so your libraries, users, watch history, playlists, and collections are all right there, just faster and with a lot more control.

<img width="1750" height="974" alt="image" src="https://github.com/user-attachments/assets/6f846af0-357f-43b0-b9d6-9699ccb271c1" />


---

## What you get

### 1. Subtitles that actually work
Enabling subtitles on the official Samsung Plex app has a nasty habit of stalling playback or forcing your server to burn them into the video. J-FLIX reads embedded MKV text subtitles (SRT and ASS) and picture subtitles (PGS and VobSub) directly and draws them on its own layer, so your video keeps direct-playing. You can switch tracks mid-watch, tweak font look and sync, or search and download missing subtitles right from the player.

<img width="1747" height="974" alt="image" src="https://github.com/user-attachments/assets/7497a008-81ba-401e-89d9-1e7b0518ad00" />

### 2. Fast(er) Direct Play
I'm not kidding. It takes a fraction of the time to start playing media on J-FLIX than it does on the Plex app. MKV, MP4, and AVI files with H.264 or HEVC up to 4K play straight on the TV's own hardware. For a file the TV can decode, J-FLIX gives the TV the file's address and starts it right away. There is no transcode negotiation with the server first, and skip markers and chapters load alongside playback instead of holding up the start. Only an audio track the TV cannot decode (usually DTS) gets converted by Plex, and the video is left alone.

### 3. Speed and smooth UI
J-FLIX is plain JavaScript with no heavy framework behind it. It opens in about a second instead of a minute, reacts on the first button press, skips off-screen rows while you scroll, and lets you turn off animations completely if you want instant jumps.

### 4. Parental controls
Lock playback for chosen content ratings (like MA 15+, R, or TV-MA) behind a numerical PIN, a remote arrow sequence, or a text password. No need to juggle separate accounts just to keep a movie locked.

<img width="1727" height="664" alt="image" src="https://github.com/user-attachments/assets/232b762a-da6c-4184-8460-91ce50b6e523" />


### 5. Insights and Diary
Your watch history should not be hidden in a web dashboard. Insights breaks down your viewing and listening stats over any period you pick, and Diary gives you a clean chronological log of films, TV episodes, and music tracks with posters and direct links back to each title.

<img width="1751" height="877" alt="image" src="https://github.com/user-attachments/assets/d3e88387-adca-4942-8f04-ea1ec389b1bc" />


### 6. Screensavers
When the TV sits idle, J-FLIX can run a slow slideshow or collage of backdrops, posters, or your own Plex photo libraries. If you want something different, there are classic DVD and J-FLIX logo savers plus live animated scenes: Aurora, Nebula, Silk, Fireflies (matched to your region's night sky), Lava, Waves, Pool, Black Hole, Pipes, Starfield, and Beziers.

<img width="1739" height="969" alt="image" src="https://github.com/user-attachments/assets/944f2746-ed99-41cb-a12c-b6607b409f14" />

### 7. Extras
Little things you end up using all the time: Seerr requests straight from the TV, YouTube season recaps, Fix Match without opening a browser, Cast on pause (see who is starring while paused), spoiler-blurred summaries for unwatched episodes, and Home trailers that can play with sound or muted.

### 8. Rewind subtitles
Missed a muffled line while watching with subtitles off? Hit rewind and J-FLIX temporarily turns subtitles on until playback passes the spot you rewound from, then turns them back off by itself.

### 9. Live Settings previews
Every visual option in Settings shows a live mini-preview right beside the menu using your actual library artwork, themes, focus styles, badges, ratings, and screensavers. Each setting also has a plain one-line description so you never have to guess what a toggle does.

<img width="1733" height="963" alt="image" src="https://github.com/user-attachments/assets/738eb1a1-5812-46c3-a83f-f0b3249b553e" />

### 10. Built for Tizen 6.0 (and newer)
Older Samsung TVs from 2020 and 2021 run Tizen 6.0 (Chromium 76), which refuses to load ES modules from local app files. J-FLIX ships as a single bundled `.wgt` targeting Chrome 76, so it installs cleanly and runs well on Tizen 6.0 as well as newer Tizen 6.5, 7, and 8 TVs.

<img width="600" height="600" alt="image" src="https://github.com/user-attachments/assets/1efaa344-82e5-48f0-bd4b-b09d4040d560" />

## And everything else

- **Full library browsing:** Movies, TV, Music, Photos, Collections, Playlists, Watchlist, Explore, Genres, Search, and Shared Servers.
- **Plex Home and multi-user:** "Who's watching?" user picker with PINs, per-user settings, and progress synced back to Plex.
- **Playback controls:** Continue Watching, Skip Intro/Credits/Recap/Ads, chapters, track switching, quality picker, and stream info.
- **Customisable Home:** Your own top bar, Home rows, pinned collections or playlists, UI scale (70% to 100%), themes, accents, and focus styles.
- **Ratings and reviews:** Show, reorder, or hide Rotten Tomatoes, IMDb, TMDb, and Oscars, plus Common Sense Media ages and critic or user reviews.
- **Music player:** Browse artists, albums, and tracks, with direct-play audio, automatic transcode fallback, and a loudness waveform progress bar coloured from the album art.
- **Smart rows and airing rows:** Toggleable rows for Top 10 this week, Because you watched, Moods, Film series, Recently aired, and Airing soon.
- **Shuffle:** Random playback from unwatched or all movies, unwatched or all TV shows, or a mix of both.

<img width="3500" height="1948" alt="image" src="https://github.com/user-attachments/assets/71c0ad1e-15d5-4bd8-b5be-bc07775a6f37" />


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
