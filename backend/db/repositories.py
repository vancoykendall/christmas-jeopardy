"""Repository helpers for GameDeck, GameSession, Player, BuzzEntry, and GameEvent."""

from __future__ import annotations

import json
from pathlib import Path
from typing import cast

from sqlmodel import Session, col, delete, select

from backend.config import HOST_EVENTS_LIMIT
from backend.db.codecs import as_event_outcome
from backend.db.tables import BuzzEntry, GameDeck, GameEvent, GameSession, Player, utcnow
from backend.schemas.common import LastClueOutcome
from backend.schemas.deck import DeckSummary, GameData
from backend.schemas.deck_migration import CURRENT_SCHEMA_VERSION, migrate_and_validate_game
from backend.schemas.state import GameEventOut, LastClueResult


def upsert_game_deck(
    db: Session,
    game_id: str,
    filename: str,
    raw_data: object,
    *,
    games_dir: Path,
    write_disk: bool = True,
) -> tuple[GameDeck, GameData, list[str]]:
    norm, warnings, orig_ver = migrate_and_validate_game(raw_data)
    clues_count = sum(len(cat["clues"]) for r in norm["rounds"] for cat in r["categories"])
    now = utcnow()

    deck = db.get(GameDeck, game_id)
    if deck is None:
        deck = GameDeck(
            id=game_id,
            filename=filename,
            title=norm["title"],
            title_accent=norm["titleAccent"],
            subtitle=norm.get("subtitle", ""),
            schema_version=norm["schemaVersion"],
            original_schema_version=orig_ver,
            rounds_count=len(norm["rounds"]),
            clues_count=clues_count,
            has_final=bool(norm.get("finalJeopardy")),
            data_json=json.dumps(norm, ensure_ascii=False),
            warnings_json=json.dumps(warnings, ensure_ascii=False),
            created_at=now,
            updated_at=now,
        )
        db.add(deck)
    else:
        deck.filename = filename
        deck.title = norm["title"]
        deck.title_accent = norm["titleAccent"]
        deck.subtitle = norm.get("subtitle", "")
        deck.schema_version = norm["schemaVersion"]
        deck.original_schema_version = orig_ver
        deck.rounds_count = len(norm["rounds"])
        deck.clues_count = clues_count
        deck.has_final = bool(norm.get("finalJeopardy"))
        deck.data_json = json.dumps(norm, ensure_ascii=False)
        deck.warnings_json = json.dumps(warnings, ensure_ascii=False)
        deck.updated_at = now

    if write_disk:
        games_dir.mkdir(parents=True, exist_ok=True)
        (games_dir / filename).write_text(
            json.dumps(norm, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    db.commit()
    db.refresh(deck)
    return deck, norm, warnings


def sync_games_from_disk(db: Session, games_dir: Path) -> None:
    """Seeds any .json files in games_dir into SQLite so disk & DB stay in sync."""
    if not games_dir.is_dir():
        return
    for path in sorted(games_dir.glob("*.json"), key=lambda p: p.name.lower()):
        game_id = path.stem
        if db.get(GameDeck, game_id) is not None:
            continue
        try:
            raw: object = json.loads(path.read_text(encoding="utf-8"))
            upsert_game_deck(db, game_id, path.name, raw, games_dir=games_dir, write_disk=False)
        except Exception:
            continue


def ensure_session(db: Session) -> GameSession:
    sess = db.get(GameSession, 1)
    if sess is None:
        default_id = "sample-dummy-game"
        if db.get(GameDeck, default_id) is None:
            first_deck = db.exec(select(GameDeck)).first()
            default_id = first_deck.id if first_deck else ""
        sess = GameSession(id=1, game_id=default_id)
        db.add(sess)
        db.commit()
        db.refresh(sess)
    return sess


def deck_summary(deck: GameDeck) -> DeckSummary:
    raw_warnings: object = json.loads(deck.warnings_json or "[]")
    warnings = [str(w) for w in raw_warnings] if isinstance(raw_warnings, list) else []
    return DeckSummary(
        id=deck.id,
        filename=deck.filename,
        title=f"{deck.title} {deck.title_accent}".strip(),
        subtitle=deck.subtitle,
        rounds=deck.rounds_count,
        clues=deck.clues_count,
        hasFinal=deck.has_final,
        schemaVersion=deck.schema_version,
        originalSchemaVersion=deck.original_schema_version,
        migrated=deck.original_schema_version != CURRENT_SCHEMA_VERSION or len(warnings) > 0,
        warnings=warnings,
        valid=True,
    )


def load_active_deck(db: Session, sess: GameSession) -> tuple[GameDeck | None, GameData | None]:
    deck = db.get(GameDeck, sess.game_id) if sess.game_id else None
    if deck is None:
        deck = db.exec(select(GameDeck)).first()
        if deck is not None:
            sess.game_id = deck.id
            db.add(sess)
            db.commit()
    if deck is None:
        return None, None
    return deck, cast(GameData, json.loads(deck.data_json))


def list_players(db: Session) -> list[Player]:
    return list(db.exec(select(Player).order_by(col(Player.joined_at), col(Player.name))).all())


def ensure_active_player(sess: GameSession, players: list[Player]) -> None:
    ids = {p.id for p in players}
    if not players:
        sess.active_player_id = None
    elif sess.active_player_id not in ids:
        sess.active_player_id = players[0].id


def list_buzzes(db: Session) -> list[BuzzEntry]:
    return list(db.exec(select(BuzzEntry).order_by(col(BuzzEntry.id))).all())


def clear_buzzes(db: Session) -> None:
    db.exec(delete(BuzzEntry))


def has_pending_buzzers(db: Session) -> bool:
    return (
        db.exec(
            select(BuzzEntry).where(col(BuzzEntry.status).in_(["active", "waiting"]))
        ).first()
        is not None
    )


def promote_next_buzz(db: Session) -> BuzzEntry | None:
    buzzes = list_buzzes(db)
    for b in buzzes:
        if b.status == "active":
            return b
    for b in buzzes:
        if b.status == "waiting":
            b.status = "active"
            db.add(b)
            return b
    return None


def clear_game_events(db: Session) -> None:
    db.exec(delete(GameEvent))


def load_host_events(db: Session, limit: int = HOST_EVENTS_LIMIT) -> list[GameEventOut]:
    rows = list(
        db.exec(
            select(GameEvent).order_by(col(GameEvent.id).desc()).limit(limit)
        ).all()
    )
    out: list[GameEventOut] = []
    for row in rows:
        if row.id is None:
            continue
        out.append(
            GameEventOut(
                id=row.id,
                createdAtMs=row.created_at_ms,
                eventType=row.event_type,
                summary=row.summary,
                cardLabel=row.card_label,
                playerId=row.player_id,
                playerName=row.player_name,
                playerAvatar=row.player_avatar,
                scoreDelta=row.score_delta,
                outcome=as_event_outcome(row.outcome),
                isClueResult=row.is_clue_result,
            )
        )
    return out


def load_last_clue_result(db: Session) -> LastClueResult | None:
    row = db.exec(
        select(GameEvent)
        .where(col(GameEvent.is_clue_result).is_(True))
        .order_by(col(GameEvent.id).desc())
        .limit(1)
    ).first()
    if row is None:
        return None
    is_correct = row.outcome == "correct"
    last_outcome: LastClueOutcome = "correct" if is_correct else "no_winner"
    return LastClueResult(
        cardLabel=row.card_label or row.summary,
        playerName=row.player_name if is_correct else None,
        playerAvatar=row.player_avatar if is_correct else None,
        outcome=last_outcome,
        scoreDelta=row.score_delta if is_correct else None,
    )
