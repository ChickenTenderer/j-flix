#!/usr/bin/env python3
"""
sync_chapters.py — Scan a directory tree of movies on Windows (or macOS/Linux),
find video files with <= 2 chapters (or 0 chapters in a chapter-capable format),
fetch matching chapters from chapterdb.plex.tv, and write them to the video file.

Requirements:
  - Python 3.8+ (standard library only, no pip packages needed)
  - ffprobe & ffmpeg on PATH (e.g. `winget install Gyan.FFmpeg`)
  - Optional (recommended for fast in-place MKV updates):
    MKVToolNix / mkvpropedit (`winget install MoritzBunkus.MKVToolNix`)

Usage (Windows PowerShell / Command Prompt):
  python sync_chapters.py "D:\\Movies" --dry-run
  python sync_chapters.py "D:\\Movies"
  python sync_chapters.py "D:\\Movies" --backup --duration-tolerance 180
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

CHAPTERDB_BASE = "https://chapterdb.plex.tv"
BROWSE_JSON_URL = f"{CHAPTERDB_BASE}/data/browse.json"

# browse.json row indices
IDX_ID = 0
IDX_TITLE = 1
IDX_TYPE = 2
IDX_DURATION_MS = 3
IDX_USER = 4
IDX_CONFIRMATIONS = 5
IDX_FLAGS = 6
IDX_CREATED = 7

FLAG_STARRED = 1
FLAG_HAS_NAMES = 2

# Video formats that support embedded chapter data
MKV_EXTS = {".mkv", ".webm"}
MP4_EXTS = {".mp4", ".m4v", ".mov"}
SUPPORTED_EXTS = MKV_EXTS | MP4_EXTS

GENERIC_CHAPTER_RE = re.compile(
    r"^(?:chapter|chap|ch|scene|title|part|track)?\s*\d+\s*$", re.IGNORECASE
)

# Common release / Plex filename noise to strip when extracting movie title
YEAR_RE = re.compile(r"[\(\[\.\s]((?:19|20)\d{2})(?:[\)\]\.\s]|$)")
NOISE_RE = re.compile(
    r"\b(?:2160p|1080p|720p|480p|4k|uhd|hdr|hdr10|dv|bluray|blu-ray|bdrip|brrip|"
    r"web-dl|webdl|webrip|dvdrip|remux|x264|x265|h\.?264|h\.?265|hevc|av1|"
    r"aac|ac3|dts|dts-hd|truehd|atmos|flac|5\.1|7\.1|10bit|proper|repack|"
    r"extended|unrated|directors?\.?cut|theatrical|edition)\b.*$",
    re.IGNORECASE,
)


def find_tool(name: str, extra_windows_paths: Optional[List[str]] = None) -> Optional[str]:
    """Locate an executable on PATH or common Windows install directories."""
    found = shutil.which(name)
    if found:
        return found
    if os.name == "nt" and extra_windows_paths:
        for candidate in extra_windows_paths:
            if os.path.isfile(candidate):
                return candidate
    return None


def get_cache_dir() -> Path:
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()
        return Path(base) / "chapterdb_sync"
    return Path(tempfile.gettempdir()) / "chapterdb_sync"


def http_get_text(url: str, timeout: int = 20) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "chapterdb-sync/1.0 (+https://chapterdb.plex.tv)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def load_browse_index(refresh: bool = False) -> dict:
    """Download and cache chapterdb.plex.tv's static browse.json index."""
    cache_dir = get_cache_dir()
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / "browse.json"

    if not refresh and cache_file.is_file():
        try:
            with cache_file.open("r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass

    print(f"Downloading chapterdb index from {BROWSE_JSON_URL} ...")
    raw = http_get_text(BROWSE_JSON_URL, timeout=60)
    data = json.loads(raw)
    try:
        with cache_file.open("w", encoding="utf-8") as f:
            f.write(raw)
    except OSError:
        pass
    return data


def normalize_title(title: str) -> str:
    """Normalize a movie title for fuzzy-exact comparison."""
    s = title.lower()
    s = s.replace("&", " and ")
    s = re.sub(r"['’`]", "", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def extract_movie_title(video_path: Path) -> str:
    """Extract a clean movie title from a filename (or parent folder if generic)."""
    stem = video_path.stem
    # If filename is very generic (e.g. "movie.mkv"), use parent folder name
    if stem.lower() in {"movie", "video", "main", "feature", "film"} and video_path.parent.name:
        stem = video_path.parent.name

    # Strip everything from year onward if present: "The Matrix (1999) 1080p" -> "The Matrix"
    m = YEAR_RE.search(stem)
    if m and m.start() > 0:
        stem = stem[: m.start()]

    # Replace dots/underscores with spaces and strip release tags
    stem = re.sub(r"[\._]+", " ", stem)
    stem = NOISE_RE.sub("", stem)
    stem = re.sub(r"[\(\[\{].*?[\)\]\}]", " ", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" -")
    return stem


def probe_video(ffprobe_path: str, video_path: Path) -> Tuple[float, int]:
    """Return (duration_seconds, chapter_count) using ffprobe."""
    cmd = [
        ffprobe_path,
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_chapters",
        str(video_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    if res.returncode != 0:
        raise RuntimeError(f"ffprobe failed: {res.stderr.strip()}")
    info = json.loads(res.stdout or "{}")
    duration = float(info.get("format", {}).get("duration") or 0.0)
    chapters = info.get("chapters") or []
    return duration, len(chapters)


def parse_timestamp_to_seconds(ts: str) -> float:
    """Parse HH:MM:SS.mmm into seconds."""
    parts = ts.strip().split(":")
    if len(parts) != 3:
        return 0.0
    h = int(parts[0])
    m = int(parts[1])
    s = float(parts[2])
    return h * 3600.0 + m * 60.0 + s


def fetch_chapters_txt(entry_id: int) -> List[Tuple[str, str]]:
    """
    Fetch https://chapterdb.plex.tv/browse/<id>.txt and return a list of
    (timestamp_str, chapter_name) tuples.
    """
    url = f"{CHAPTERDB_BASE}/browse/{entry_id}.txt"
    text = http_get_text(url)
    times: Dict[int, str] = {}
    names: Dict[int, str] = {}

    for line in text.splitlines():
        line = line.strip()
        if not line or "=" not in line:
            continue
        key, val = line.split("=", 1)
        m_name = re.match(r"^CHAPTER(\d+)NAME$", key, re.IGNORECASE)
        if m_name:
            names[int(m_name.group(1))] = val.strip()
            continue
        m_time = re.match(r"^CHAPTER(\d+)$", key, re.IGNORECASE)
        if m_time:
            times[int(m_time.group(1))] = val.strip()

    chapters: List[Tuple[str, str]] = []
    for idx in sorted(times.keys()):
        chapters.append((times[idx], names.get(idx, "")))
    return chapters


def fetch_star_count(entry_id: int) -> int:
    """Fetch exact star count from /browse/<id> HTML (only called for starred entries)."""
    try:
        html = http_get_text(f"{CHAPTERDB_BASE}/browse/{entry_id}")
        m = re.search(r"<b>(\d+)</b>\s*<svg[^>]*><use[^>]*#star", html)
        if m:
            return int(m.group(1))
    except Exception:
        pass
    return 1


def has_generic_names(chapters: List[Tuple[str, str]]) -> bool:
    """Return True if the chapter list has generic names like 'Chapter 1' or empty names."""
    if not chapters:
        return True
    generic = 0
    for _, name in chapters:
        cleaned = name.strip()
        if not cleaned or GENERIC_CHAPTER_RE.match(cleaned):
            generic += 1
    return generic >= (len(chapters) / 2.0)


def find_matching_rows(index: dict, movie_title: str) -> List[list]:
    """Find all browse.json rows matching movie_title."""
    norm_target = normalize_title(movie_title)
    if not norm_target:
        return []

    exact: List[list] = []
    for row in index["rows"]:
        if normalize_title(row[IDX_TITLE]) == norm_target:
            exact.append(row)
    return exact


def select_chapters_for_movie(
    index: dict,
    movie_title: str,
    video_duration: float,
    duration_tolerance: float,
) -> Optional[Tuple[int, List[Tuple[str, str]], Optional[int]]]:
    """
    Choose the best chapterdb entry for movie_title & video_duration.

    Returns (chosen_entry_id, chapters, name_source_entry_id_or_None) or None.
    """
    rows = find_matching_rows(index, movie_title)
    if not rows:
        return None

    # Split into entries with known duration vs 00:00.00 (unknown duration)
    known_candidates: List[Tuple[list, float]] = []
    zero_dur_rows: List[list] = []

    for r in rows:
        dur_ms = r[IDX_DURATION_MS] or 0
        if dur_ms > 0:
            dur_s = dur_ms / 1000.0
            diff = abs(dur_s - video_duration)
            if diff <= duration_tolerance:
                known_candidates.append((r, diff))
        else:
            zero_dur_rows.append(r)

    # Sort known-duration candidates: starred first, then confirmations (likes), then closer duration
    known_candidates.sort(
        key=lambda item: (
            1 if (item[0][IDX_FLAGS] & FLAG_STARRED) else 0,
            item[0][IDX_CONFIRMATIONS],
            1 if (item[0][IDX_FLAGS] & FLAG_HAS_NAMES) else 0,
            -item[1],
        ),
        reverse=True,
    )

    # If multiple starred candidates exist, refine top 5 by exact star count
    top_known = known_candidates[:10]
    starred_top = [c for c in top_known if c[0][IDX_FLAGS] & FLAG_STARRED]
    if len(starred_top) > 1:
        star_counts = {c[0][IDX_ID]: fetch_star_count(c[0][IDX_ID]) for c in starred_top[:5]}
        top_known.sort(
            key=lambda item: (
                star_counts.get(item[0][IDX_ID], 1 if (item[0][IDX_FLAGS] & FLAG_STARRED) else 0),
                item[0][IDX_CONFIRMATIONS],
                1 if (item[0][IDX_FLAGS] & FLAG_HAS_NAMES) else 0,
                -item[1],
            ),
            reverse=True,
        )

    chosen_row: Optional[list] = None
    chosen_chapters: Optional[List[Tuple[str, str]]] = None

    for r, _diff in top_known:
        try:
            chaps = fetch_chapters_txt(r[IDX_ID])
        except Exception:
            continue
        if len(chaps) <= 2:
            continue
        # Double-check last chapter timestamp does not exceed video duration
        last_ts = parse_timestamp_to_seconds(chaps[-1][0])
        if video_duration > 0 and last_ts > video_duration:
            continue
        chosen_row = r
        chosen_chapters = chaps
        break

    # Fallback: entries whose duration on the site is 00:00.00
    if chosen_row is None and zero_dur_rows:
        zero_dur_rows.sort(
            key=lambda r: (
                1 if (r[IDX_FLAGS] & FLAG_STARRED) else 0,
                r[IDX_CONFIRMATIONS],
                1 if (r[IDX_FLAGS] & FLAG_HAS_NAMES) else 0,
            ),
            reverse=True,
        )
        for r in zero_dur_rows[:15]:
            try:
                chaps = fetch_chapters_txt(r[IDX_ID])
            except Exception:
                continue
            if len(chaps) <= 2:
                continue
            last_ts = parse_timestamp_to_seconds(chaps[-1][0])
            if video_duration > 0 and last_ts > video_duration:
                continue
            chosen_row = r
            chosen_chapters = chaps
            break

    if chosen_row is None or chosen_chapters is None:
        return None

    # If the chosen entry only has generic names ("Chapter 1", "Chapter 2", ...),
    # look at other entries for the same movie that have real names and the EXACT same chapter count.
    name_source_id: Optional[int] = None
    if has_generic_names(chosen_chapters):
        target_count = len(chosen_chapters)
        named_candidates = [
            r
            for r in rows
            if r[IDX_ID] != chosen_row[IDX_ID] and (r[IDX_FLAGS] & FLAG_HAS_NAMES)
        ]
        named_candidates.sort(
            key=lambda r: (
                1 if (r[IDX_FLAGS] & FLAG_STARRED) else 0,
                r[IDX_CONFIRMATIONS],
            ),
            reverse=True,
        )
        for r in named_candidates[:20]:
            try:
                alt_chaps = fetch_chapters_txt(r[IDX_ID])
            except Exception:
                continue
            if len(alt_chaps) == target_count and not has_generic_names(alt_chaps):
                chosen_chapters = [
                    (chosen_chapters[i][0], alt_chaps[i][1]) for i in range(target_count)
                ]
                name_source_id = r[IDX_ID]
                break

    return chosen_row[IDX_ID], chosen_chapters, name_source_id


def format_ogm_chapters(chapters: List[Tuple[str, str]]) -> str:
    """Format chapters as OGM text (for mkvpropedit)."""
    lines: List[str] = []
    for i, (ts, name) in enumerate(chapters, start=1):
        num = f"{i:02d}"
        lines.append(f"CHAPTER{num}={ts}")
        lines.append(f"CHAPTER{num}NAME={name or f'Chapter {i}'}")
    return "\n".join(lines) + "\n"


def format_ffmetadata(chapters: List[Tuple[str, str]], video_duration: float) -> str:
    """Format chapters as FFMETADATA1 (for ffmpeg)."""
    lines = [";FFMETADATA1"]
    starts_ms = [int(round(parse_timestamp_to_seconds(ts) * 1000)) for ts, _ in chapters]
    total_ms = int(round(video_duration * 1000))

    for i, (_, name) in enumerate(chapters):
        start = starts_ms[i]
        if i + 1 < len(chapters):
            end = max(start, starts_ms[i + 1] - 1)
        else:
            end = max(start, total_ms)
        safe_title = (name or f"Chapter {i + 1}").replace("\\", "\\\\").replace("=", "\\=").replace(";", "\\;").replace("#", "\\#").replace("\n", " ")
        lines.append("[CHAPTER]")
        lines.append("TIMEBASE=1/1000")
        lines.append(f"START={start}")
        lines.append(f"END={end}")
        lines.append(f"title={safe_title}")
    return "\n".join(lines) + "\n"


def write_chapters(
    video_path: Path,
    chapters: List[Tuple[str, str]],
    video_duration: float,
    ffmpeg_path: Optional[str],
    mkvpropedit_path: Optional[str],
    keep_backup: bool,
) -> str:
    """Write chapters into video_path. Returns the method used."""
    ext = video_path.suffix.lower()

    if keep_backup:
        backup_path = video_path.with_suffix(video_path.suffix + ".bak")
        if not backup_path.exists():
            shutil.copy2(video_path, backup_path)

    # Fast in-place path for MKV/WebM when mkvpropedit is available
    if ext in MKV_EXTS and mkvpropedit_path:
        with tempfile.NamedTemporaryFile("w", suffix=".txt", encoding="utf-8", delete=False) as tf:
            tf.write(format_ogm_chapters(chapters))
            chap_file = tf.name
        try:
            res = subprocess.run(
                [mkvpropedit_path, str(video_path), "--chapters", chap_file],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
            )
            if res.returncode != 0:
                raise RuntimeError(f"mkvpropedit failed: {res.stdout} {res.stderr}".strip())
        finally:
            try:
                os.remove(chap_file)
            except OSError:
                pass
        return "mkvpropedit (in-place)"

    # General ffmpeg remux path (MP4/M4V/MOV, or MKV without mkvpropedit)
    if not ffmpeg_path:
        raise RuntimeError("ffmpeg is required to write chapters to this file format.")

    with tempfile.NamedTemporaryFile("w", suffix=".ffmeta", encoding="utf-8", delete=False) as tf:
        tf.write(format_ffmetadata(chapters, video_duration))
        meta_file = tf.name

    tmp_out = video_path.with_name(f"{video_path.stem}.chapters_tmp{video_path.suffix}")
    try:
        cmd = [
            ffmpeg_path,
            "-y",
            "-v",
            "error",
            "-i",
            str(video_path),
            "-i",
            meta_file,
            "-map",
            "0",
            "-map_metadata",
            "0",
            "-map_chapters",
            "1",
            "-c",
            "copy",
        ]
        if ext in MP4_EXTS:
            cmd += ["-movflags", "+faststart"]
        cmd.append(str(tmp_out))

        res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        if res.returncode != 0:
            raise RuntimeError(f"ffmpeg failed: {res.stderr.strip()}")
        os.replace(tmp_out, video_path)
    finally:
        for p in (meta_file, str(tmp_out)):
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass
    return "ffmpeg (remux)"


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Add missing movie chapters from chapterdb.plex.tv to video files."
    )
    parser.add_argument("directory", help="Root directory containing movie folders")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview matches without modifying any video files",
    )
    parser.add_argument(
        "--backup",
        action="store_true",
        help="Save a .bak copy of each video file before modifying it",
    )
    parser.add_argument(
        "--duration-tolerance",
        type=float,
        default=120.0,
        help="Max allowed difference in seconds between video and chapterdb duration (default: 120)",
    )
    parser.add_argument(
        "--refresh-index",
        action="store_true",
        help="Force re-downloading the chapterdb.plex.tv index",
    )
    args = parser.parse_args()

    root = Path(args.directory)
    if not root.is_dir():
        print(f"Error: directory not found: {root}", file=sys.stderr)
        return 1

    ffprobe_path = find_tool("ffprobe")
    ffmpeg_path = find_tool("ffmpeg")
    mkvpropedit_path = find_tool(
        "mkvpropedit",
        extra_windows_paths=[
            r"C:\Program Files\MKVToolNix\mkvpropedit.exe",
            r"C:\Program Files (x86)\MKVToolNix\mkvpropedit.exe",
        ],
    )

    if not ffprobe_path:
        print("Error: ffprobe not found on PATH. Install FFmpeg (e.g. `winget install Gyan.FFmpeg`).", file=sys.stderr)
        return 1

    index = load_browse_index(refresh=args.refresh_index)
    print(f"Loaded {len(index['rows']):,} chapter sets from chapterdb.plex.tv.")

    scanned = 0
    updated = 0
    skipped = 0
    not_found = 0

    for dirpath, _dirnames, filenames in os.walk(root):
        for fname in sorted(filenames):
            fpath = Path(dirpath) / fname
            if fpath.suffix.lower() not in SUPPORTED_EXTS:
                continue

            scanned += 1
            try:
                duration, chap_count = probe_video(ffprobe_path, fpath)
            except Exception as exc:
                print(f"[ERROR] {fpath}: {exc}")
                continue

            if chap_count > 2:
                skipped += 1
                continue

            title = extract_movie_title(fpath)
            print(f"\n[NEED] {fpath}")
            print(f"       Title: '{title}' | Duration: {duration/60:.1f}m | Existing chapters: {chap_count}")

            match = select_chapters_for_movie(index, title, duration, args.duration_tolerance)
            if not match:
                print(f"       -> No matching chapter set found on chapterdb.plex.tv")
                not_found += 1
                continue

            entry_id, chapters, name_src_id = match
            extra = f" (names borrowed from #{name_src_id})" if name_src_id else ""
            print(f"       -> Matched #{entry_id} ({len(chapters)} chapters){extra}")

            if args.dry_run:
                print("       -> [DRY RUN] Would write chapters:")
                for ts, name in chapters[:5]:
                    print(f"          {ts}  {name}")
                if len(chapters) > 5:
                    print(f"          ... ({len(chapters) - 5} more)")
                updated += 1
                continue

            try:
                method = write_chapters(
                    fpath, chapters, duration, ffmpeg_path, mkvpropedit_path, args.backup
                )
                print(f"       -> Wrote {len(chapters)} chapters via {method}")
                updated += 1
            except Exception as exc:
                print(f"       -> [ERROR] Failed to write chapters: {exc}")

    print(
        f"\nDone. Scanned: {scanned} | Already had >2 chapters: {skipped} | "
        f"{'Would update' if args.dry_run else 'Updated'}: {updated} | Not found: {not_found}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
