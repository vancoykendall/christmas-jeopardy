"""
Versioned schema, validation, and automatic migration for Jeopardy game JSON files.

Supports legacy (unversioned / schemaVersion=0) files, alternate field names,
string dollar values (e.g. "$200"), and missing optional fields so older decks
continue to load cleanly even as the schema evolves.
"""

from __future__ import annotations

import copy
import re

from backend.schemas.common import ImagePosition
from backend.schemas.deck import (
    CategoryData,
    ClueData,
    FinalJeopardyData,
    GameData,
    RoundData,
)

CURRENT_SCHEMA_VERSION = 1

JSON_SCHEMA: dict[str, object] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "Christmas Jeopardy Game",
    "type": "object",
    "required": ["schemaVersion", "rounds"],
    "properties": {
        "schemaVersion": {"type": "integer", "const": CURRENT_SCHEMA_VERSION},
        "title": {"type": "string"},
        "titleAccent": {"type": "string"},
        "subtitle": {"type": "string"},
        "currency": {"type": "string"},
        "timerSeconds": {"type": "integer", "minimum": 5, "maximum": 300},
        "teams": {"type": "array", "items": {"type": "string"}},
        "rounds": {
            "type": "array",
            "minItems": 1,
            "items": {
                "type": "object",
                "required": ["id", "name", "categories"],
                "properties": {
                    "id": {"type": "string"},
                    "accentPrefix": {"type": "string"},
                    "name": {"type": "string"},
                    "categories": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "required": ["title", "clues"],
                            "properties": {
                                "title": {"type": "string"},
                                "clues": {
                                    "type": "array",
                                    "minItems": 1,
                                    "items": {
                                        "type": "object",
                                        "required": ["value", "clue", "answer"],
                                        "properties": {
                                            "value": {"type": "integer", "minimum": 0},
                                            "clue": {"type": "string"},
                                            "answer": {"type": "string"},
                                            "dailyDouble": {"type": "boolean"},
                                            "image": {"type": "string"},
                                            "imagePosition": {"type": "string", "enum": ["left", "right"]},
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
        "finalJeopardy": {
            "type": ["object", "null"],
            "properties": {
                "category": {"type": "string"},
                "prompt": {"type": "string"},
                "clue": {"type": "string"},
                "answer": {"type": "string"},
            },
        },
    },
}


def _parse_int(val: object, fallback: int) -> tuple[int, bool]:
    if isinstance(val, bool):
        return fallback, True
    if isinstance(val, (int, float)):
        return max(0, int(round(val))), False
    if isinstance(val, str):
        cleaned = re.sub(r"[^0-9.-]", "", val)
        if cleaned:
            try:
                return max(0, int(round(float(cleaned)))), True
            except ValueError:
                pass
    return fallback, True


def _clean_str(val: object, fallback: str = "") -> str:
    if isinstance(val, str):
        return val.strip()
    if val is None:
        return fallback
    return str(val).strip()


def migrate_and_validate_game(raw: object) -> tuple[GameData, list[str], int]:
    """
    Migrates and normalizes any legacy or current game JSON into CURRENT_SCHEMA_VERSION.
    Returns (normalized_game, warnings, original_schema_version).
    Raises ValueError if the data has no usable rounds/categories/clues.
    """
    if not isinstance(raw, dict):
        raise ValueError("Game JSON root must be an object.")

    src: dict[str, object] = copy.deepcopy(raw)
    warnings: list[str] = []

    raw_ver = src.get("schemaVersion")
    if isinstance(raw_ver, int) and not isinstance(raw_ver, bool) and raw_ver >= 1:
        original_version = raw_ver
        if raw_ver > CURRENT_SCHEMA_VERSION:
            warnings.append(
                f"File targets newer schemaVersion {raw_ver}; normalized for v{CURRENT_SCHEMA_VERSION}."
            )
    else:
        original_version = 0
        warnings.append(f"Added missing schemaVersion (migrated legacy format to v{CURRENT_SCHEMA_VERSION}).")

    title = _clean_str(src.get("title"), "Christmas") or "Christmas"
    title_accent = _clean_str(src.get("titleAccent"), "Jeopardy") or "Jeopardy"
    subtitle = _clean_str(src.get("subtitle"), "")
    currency = _clean_str(src.get("currency"), "$") or "$"

    timer_val, timer_coerced = _parse_int(src.get("timerSeconds", 20), 20)
    timer_seconds = max(5, min(300, timer_val or 20))
    if "timerSeconds" in src and timer_coerced:
        warnings.append(f"Normalized timerSeconds to {timer_seconds}.")

    raw_teams = src.get("teams")
    teams: list[str] = []
    if isinstance(raw_teams, list) and raw_teams:
        teams = [_clean_str(t) for t in raw_teams if _clean_str(t)]
    if not teams:
        teams = ["Team 1", "Team 2", "Team 3"]

    # Legacy support: if categories are at top level without a rounds array
    raw_rounds = src.get("rounds")
    if not isinstance(raw_rounds, list) and isinstance(src.get("categories"), list):
        raw_rounds = [
            {"id": "round-1", "accentPrefix": "", "name": "The Board", "categories": src["categories"]}
        ]
        warnings.append("Wrapped top-level 'categories' into a 'rounds' array.")

    if not isinstance(raw_rounds, list) or not raw_rounds:
        raise ValueError('Game JSON must include a non-empty "rounds" array.')

    normalized_rounds: list[RoundData] = []
    for r_idx, r_obj in enumerate(raw_rounds):
        if not isinstance(r_obj, dict):
            warnings.append(f"Skipped invalid round entry at index {r_idx}.")
            continue
        raw_cats = r_obj.get("categories")
        if not isinstance(raw_cats, list) or not raw_cats:
            warnings.append(f"Skipped round {r_idx + 1} with no categories.")
            continue

        base_step = 200 if r_idx >= 1 else 100
        norm_cats: list[CategoryData] = []
        for c_idx, c_obj in enumerate(raw_cats):
            if not isinstance(c_obj, dict):
                warnings.append(f"Skipped invalid category in round {r_idx + 1}.")
                continue
            cat_title = _clean_str(c_obj.get("title") or c_obj.get("name"), f"Category {c_idx + 1}")
            if not c_obj.get("title"):
                warnings.append(f"Filled missing category title '{cat_title}' in round {r_idx + 1}.")

            raw_clues = c_obj.get("clues") or c_obj.get("questions")
            if not isinstance(raw_clues, list) or not raw_clues:
                warnings.append(f"Skipped empty category '{cat_title}'.")
                continue

            norm_clues: list[ClueData] = []
            for q_idx, q_obj in enumerate(raw_clues):
                if not isinstance(q_obj, dict):
                    warnings.append(f"Skipped invalid clue in '{cat_title}'.")
                    continue
                default_val = (q_idx + 1) * base_step
                val, val_coerced = _parse_int(q_obj.get("value", q_obj.get("points", default_val)), default_val)
                if val_coerced and "value" in q_obj:
                    warnings.append(f"Normalized clue value in '{cat_title}' row {q_idx + 1} to {val}.")

                clue_text = _clean_str(
                    q_obj.get("clue") if "clue" in q_obj else (q_obj.get("question") or q_obj.get("prompt")),
                    "",
                )
                ans_text = _clean_str(
                    q_obj.get("answer") if "answer" in q_obj else q_obj.get("response"),
                    "",
                )
                if not clue_text:
                    clue_text = "(Missing clue text)"
                    warnings.append(f"Filled missing clue text in '{cat_title}' ({currency}{val}).")
                if not ans_text:
                    ans_text = "(Missing answer)"
                    warnings.append(f"Filled missing answer in '{cat_title}' ({currency}{val}).")

                clue_out: ClueData = {
                    "value": val,
                    "clue": clue_text,
                    "answer": ans_text,
                }
                if bool(q_obj.get("dailyDouble") or q_obj.get("isDailyDouble")):
                    clue_out["dailyDouble"] = True

                img = _clean_str(q_obj.get("image") or q_obj.get("img"), "")
                if img:
                    clue_out["image"] = img
                    pos_raw = _clean_str(q_obj.get("imagePosition"), "right").lower()
                    pos: ImagePosition = "left" if pos_raw == "left" else "right"
                    clue_out["imagePosition"] = pos

                norm_clues.append(clue_out)

            if norm_clues:
                norm_cats.append({"title": cat_title, "clues": norm_clues})

        if norm_cats:
            default_name = "The Board" if r_idx == 0 else "Board"
            default_accent = "" if r_idx == 0 else ("Double Jeopardy" if r_idx == 1 else f"Round {r_idx + 1}")
            normalized_rounds.append(
                {
                    "id": _clean_str(r_obj.get("id"), f"round-{r_idx + 1}") or f"round-{r_idx + 1}",
                    "accentPrefix": (
                        _clean_str(r_obj.get("accentPrefix"), default_accent)
                        if "accentPrefix" in r_obj
                        else default_accent
                    ),
                    "name": _clean_str(r_obj.get("name"), default_name) or default_name,
                    "categories": norm_cats,
                }
            )

    if not normalized_rounds:
        raise ValueError("No valid rounds or clues found in game JSON.")

    fj_out: FinalJeopardyData | None = None
    raw_fj = src.get("finalJeopardy") or src.get("final")
    if isinstance(raw_fj, dict):
        fj_clue = _clean_str(raw_fj.get("clue") if "clue" in raw_fj else raw_fj.get("question"), "")
        fj_ans = _clean_str(raw_fj.get("answer") if "answer" in raw_fj else raw_fj.get("response"), "")
        if fj_clue or fj_ans:
            fj_cat = _clean_str(raw_fj.get("category"), "Final Jeopardy") or "Final Jeopardy"
            fj_prompt = _clean_str(raw_fj.get("prompt"), f"Place your wagers! The category is {fj_cat}.")
            fj_out = {
                "category": fj_cat,
                "prompt": fj_prompt,
                "clue": fj_clue or "(Missing final clue)",
                "answer": fj_ans or "(Missing final answer)",
            }

    normalized: GameData = {
        "schemaVersion": CURRENT_SCHEMA_VERSION,
        "title": title,
        "titleAccent": title_accent,
        "subtitle": subtitle,
        "currency": currency,
        "timerSeconds": timer_seconds,
        "teams": teams,
        "rounds": normalized_rounds,
    }
    if fj_out is not None:
        normalized["finalJeopardy"] = fj_out

    return normalized, warnings, original_version
