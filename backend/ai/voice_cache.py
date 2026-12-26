"""On-disk tts_cache/ manifest and atomic MP3 voice preparation."""

from __future__ import annotations

import asyncio
import hashlib
import inspect
import json
import logging
import os
import re
import shutil
import time
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path
from typing import Any

from backend.ai.tts import EdgeTtsResult, synthesize_edge_tts
from backend.config import BASE_DIR, DEFAULT_EDGE_VOICE
from backend.schemas.common import WordTiming
from backend.schemas.deck import GameData

logger = logging.getLogger("jeopardy.ai")

DEFAULT_TTS_CACHE_DIR = BASE_DIR / "tts_cache"


def _safe_deck_id(deck_id: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", deck_id.strip()).strip("-")
    return slug[:64] or "default"


def _deck_cache_dir(deck_id: str, cache_dir: Path | None = None) -> Path:
    root = cache_dir if cache_dir is not None else DEFAULT_TTS_CACHE_DIR
    return root / _safe_deck_id(deck_id)


def _clue_text_hash(clue_text: str) -> str:
    return hashlib.sha256(clue_text.strip().encode("utf-8")).hexdigest()


def collect_deck_clues(game_data: GameData | Mapping[str, Any]) -> list[tuple[str, str]]:
    """Return all (key, clue_text) pairs across rounds plus ('final', clue) if Final Jeopardy exists."""
    clues: list[tuple[str, str]] = []
    rounds = game_data.get("rounds")
    if isinstance(rounds, list):
        for r_idx, rnd in enumerate(rounds):
            if not isinstance(rnd, Mapping):
                continue
            categories = rnd.get("categories")
            if not isinstance(categories, list):
                continue
            for c_idx, cat in enumerate(categories):
                if not isinstance(cat, Mapping):
                    continue
                cat_clues = cat.get("clues")
                if not isinstance(cat_clues, list):
                    continue
                for cl_idx, clue in enumerate(cat_clues):
                    if not isinstance(clue, Mapping):
                        continue
                    text = str(clue.get("clue", "")).strip()
                    if text:
                        clues.append((f"{r_idx}:{c_idx}:{cl_idx}", text))
    fj = game_data.get("finalJeopardy")
    if isinstance(fj, Mapping):
        fj_text = str(fj.get("clue", "")).strip()
        if fj_text:
            clues.append(("final", fj_text))
    return clues


def _load_manifest(deck_dir: Path) -> dict[str, Any] | None:
    manifest_path = deck_dir / "manifest.json"
    if not manifest_path.is_file():
        return None
    try:
        raw: Any = json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(raw, dict):
        return None
    entries = raw.get("entries")
    if not isinstance(entries, dict):
        return None
    return raw


def _write_manifest_atomic(deck_dir: Path, manifest: dict[str, Any]) -> None:
    deck_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = deck_dir / "manifest.json"
    tmp_path = deck_dir / f".manifest.{os.getpid()}.{time.monotonic_ns()}.tmp"
    try:
        tmp_path.write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        os.replace(tmp_path, manifest_path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _is_valid_manifest_entry(deck_dir: Path, entry: Any, expected_hash: str) -> bool:
    if not isinstance(entry, dict):
        return False
    if entry.get("textHash") != expected_hash:
        return False
    file_name = entry.get("file")
    if not isinstance(file_name, str) or not file_name or Path(file_name).name != file_name:
        return False
    duration_ms = entry.get("durationMs")
    if not isinstance(duration_ms, int) or isinstance(duration_ms, bool) or duration_ms <= 0:
        return False
    word_timings = entry.get("wordTimings")
    if not isinstance(word_timings, list):
        return False
    mp3_path = deck_dir / file_name
    try:
        return mp3_path.is_file() and mp3_path.stat().st_size > 0
    except OSError:
        return False


def get_deck_voice_status(
    deck_id: str,
    game_data: GameData | Mapping[str, Any],
    voice: str = DEFAULT_EDGE_VOICE,
    *,
    cache_dir: Path | None = None,
) -> tuple[bool, int, int]:
    """Check manifest.json + .mp3 existence + textHash match for every clue in game_data."""
    clues = collect_deck_clues(game_data)
    total_count = len(clues)
    if total_count == 0:
        return False, 0, 0

    deck_dir = _deck_cache_dir(deck_id, cache_dir=cache_dir)
    manifest = _load_manifest(deck_dir)
    if manifest is None or manifest.get("voice") != voice:
        return False, 0, total_count

    entries = manifest.get("entries")
    if not isinstance(entries, dict):
        return False, 0, total_count

    prepared_count = 0
    for key, clue_text in clues:
        expected_hash = _clue_text_hash(clue_text)
        if _is_valid_manifest_entry(deck_dir, entries.get(key), expected_hash):
            prepared_count += 1

    return prepared_count == total_count, prepared_count, total_count


def load_prepared_clue_tts(
    deck_id: str,
    key: str,
    clue_text: str,
    voice: str = DEFAULT_EDGE_VOICE,
    *,
    cache_dir: Path | None = None,
) -> EdgeTtsResult | None:
    """Load prepared MP3 bytes + duration_ms + word_timings directly from disk (0ms, zero network)."""
    clean_text = clue_text.strip()
    if not clean_text:
        return None
    deck_dir = _deck_cache_dir(deck_id, cache_dir=cache_dir)
    manifest = _load_manifest(deck_dir)
    if manifest is None or manifest.get("voice") != voice:
        return None
    entries = manifest.get("entries")
    if not isinstance(entries, dict):
        return None
    expected_hash = _clue_text_hash(clean_text)
    entry = entries.get(key)
    if not _is_valid_manifest_entry(deck_dir, entry, expected_hash):
        return None
    assert isinstance(entry, dict)
    mp3_path = deck_dir / str(entry["file"])
    try:
        audio_bytes = mp3_path.read_bytes()
    except OSError:
        return None
    if not audio_bytes:
        return None
    try:
        word_timings = [WordTiming.model_validate(wt) for wt in entry["wordTimings"]]
    except Exception:
        return None
    duration_ms = int(entry["durationMs"])
    return EdgeTtsResult(
        audio_bytes=audio_bytes,
        duration_ms=duration_ms,
        word_timings=word_timings,
        media_type="audio/mpeg",
    )


def delete_deck_voice_cache(deck_id: str, *, cache_dir: Path | None = None) -> None:
    """Remove persisted TTS assets for a deleted deck."""
    deck_dir = _deck_cache_dir(deck_id, cache_dir=cache_dir)
    if deck_dir.is_dir():
        shutil.rmtree(deck_dir, ignore_errors=True)


async def prepare_deck_voice(
    deck_id: str,
    game_data: GameData | Mapping[str, Any],
    voice: str = DEFAULT_EDGE_VOICE,
    on_progress: Callable[[int, int], Awaitable[None] | None] | None = None,
    *,
    cache_dir: Path | None = None,
) -> tuple[bool, int, int]:
    """Synthesize only missing/changed clues for a deck into persistent disk storage."""
    clues = collect_deck_clues(game_data)
    total_count = len(clues)
    if total_count == 0:
        return False, 0, 0

    t_start = time.monotonic()
    deck_dir = _deck_cache_dir(deck_id, cache_dir=cache_dir)
    deck_dir.mkdir(parents=True, exist_ok=True)

    existing_manifest = _load_manifest(deck_dir)
    existing_entries: dict[str, Any] = {}
    if existing_manifest is not None and existing_manifest.get("voice") == voice:
        raw_entries = existing_manifest.get("entries")
        if isinstance(raw_entries, dict):
            existing_entries = dict(raw_entries)

    entries: dict[str, Any] = {}
    missing: list[tuple[str, str, str]] = []
    for key, clue_text in clues:
        text_hash = _clue_text_hash(clue_text)
        prev = existing_entries.get(key)
        if _is_valid_manifest_entry(deck_dir, prev, text_hash):
            entries[key] = prev
        else:
            missing.append((key, clue_text, text_hash))

    cached_count = len(entries)
    prepared_count = cached_count

    async def _emit_progress(done: int, total: int) -> None:
        if on_progress is None:
            return
        maybe_awaitable = on_progress(done, total)
        if inspect.isawaitable(maybe_awaitable):
            await maybe_awaitable

    await _emit_progress(prepared_count, total_count)

    if missing:
        sem = asyncio.Semaphore(4)
        manifest_lock = asyncio.Lock()

        async def _synth_one(key: str, clue_text: str, text_hash: str) -> None:
            nonlocal prepared_count
            async with sem:
                t_clue = time.monotonic()
                res = await synthesize_edge_tts(clue_text, voice=voice)
                file_name = f"{text_hash[:16]}.mp3"
                mp3_path = deck_dir / file_name
                tmp_mp3 = deck_dir / f".{file_name}.{key.replace(':', '_')}.{time.monotonic_ns()}.tmp"
                try:
                    tmp_mp3.write_bytes(res.audio_bytes)
                    os.replace(tmp_mp3, mp3_path)
                finally:
                    if tmp_mp3.exists():
                        try:
                            tmp_mp3.unlink()
                        except OSError:
                            pass

                async with manifest_lock:
                    entries[key] = {
                        "file": file_name,
                        "textHash": text_hash,
                        "durationMs": res.duration_ms,
                        "wordTimings": [wt.model_dump() for wt in res.word_timings],
                    }
                    _write_manifest_atomic(deck_dir, {"voice": voice, "entries": entries})
                    prepared_count += 1
                    current_done = prepared_count

                logger.info(
                    "Prepared voice [%s] %s (%d/%d) in %.0fms -> %s (%d bytes, %d words, %dms)",
                    deck_id,
                    key,
                    current_done,
                    total_count,
                    (time.monotonic() - t_clue) * 1000,
                    file_name,
                    len(res.audio_bytes),
                    len(res.word_timings),
                    res.duration_ms,
                )
                await _emit_progress(current_done, total_count)

        await asyncio.gather(*(_synth_one(k, txt, h) for k, txt, h in missing))
    else:
        _write_manifest_atomic(deck_dir, {"voice": voice, "entries": entries})

    # Prune stale .mp3 files no longer referenced by manifest.json
    referenced_files = {
        str(e["file"]) for e in entries.values() if isinstance(e, dict) and isinstance(e.get("file"), str)
    }
    for mp3_file in deck_dir.glob("*.mp3"):
        if mp3_file.name not in referenced_files:
            try:
                mp3_file.unlink()
            except OSError:
                pass

    ready, final_prepared, final_total = get_deck_voice_status(
        deck_id, game_data, voice=voice, cache_dir=cache_dir
    )
    logger.info(
        "Voice preparation complete for deck [%s]: %d/%d ready (%d synthesized, %d cached) in %.2fs",
        deck_id,
        final_prepared,
        final_total,
        len(missing),
        cached_count,
        time.monotonic() - t_start,
    )
    return ready, final_prepared, final_total
