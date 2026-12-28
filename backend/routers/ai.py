"""AI Host endpoints: TTS audio, voice card pick, voice answer, and mic override."""

from __future__ import annotations

import time

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from sqlmodel import Session

from backend.ai import llm as ai_llm
from backend.config import AI_MAX_AUDIO_BYTES, DEFAULT_STT_MODEL, STT_MODEL_OPTIONS
from backend.db.codecs import sanitize_str
from backend.db.repositories import ensure_session
from backend.deps import ServiceContainer, get_db, get_services
from backend.schemas.api import (
    AiMicOverrideRequest,
    LiveTranscriptRequest,
    StateResponse,
    TestSttResponse,
    VoicePickResponse,
)

router = APIRouter()


async def _read_audio_upload(audio: UploadFile | None) -> tuple[bytes, str]:
    audio_bytes = b""
    media_type = "audio/webm"
    if audio is not None:
        raw_audio = await audio.read(AI_MAX_AUDIO_BYTES + 1)
        if len(raw_audio) > AI_MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail="Audio clip exceeds 5 MB limit")
        audio_bytes = raw_audio
        if audio.content_type:
            media_type = audio.content_type.split(";", 1)[0].strip() or "audio/webm"
    return audio_bytes, media_type


@router.post("/api/host/ai/mic-override")
async def api_host_ai_mic_override(
    body: AiMicOverrideRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.game.host_ai_mic_override(db, body)


@router.post("/api/player/voice-pick")
async def api_player_voice_pick(
    playerId: str = Form(...),
    audio: UploadFile | None = File(None),
    textPick: str | None = Form(None),
    services: ServiceContainer = Depends(get_services),
) -> VoicePickResponse:
    audio_bytes, media_type = await _read_audio_upload(audio)
    clean_text = sanitize_str(textPick, 200) if textPick is not None else ""
    return await services.ai.handle_voice_pick(playerId, audio_bytes, media_type, clean_text)


@router.post("/api/player/live-transcript")
async def api_player_live_transcript(
    body: LiveTranscriptRequest,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    async with services.runtime.state_lock:
        return services.ai.handle_live_transcript(db, body.playerId, body.transcript)


@router.post("/api/player/live-audio-chunk")
async def api_player_live_audio_chunk(
    playerId: str = Form(...),
    audio: UploadFile = File(...),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    audio_bytes, media_type = await _read_audio_upload(audio)
    return await services.ai.handle_live_audio_chunk(playerId, audio_bytes, media_type)


@router.post("/api/player/voice-answer")
async def api_player_voice_answer(
    playerId: str = Form(...),
    audio: UploadFile | None = File(None),
    textAnswer: str | None = Form(None),
    services: ServiceContainer = Depends(get_services),
) -> StateResponse:
    audio_bytes, media_type = await _read_audio_upload(audio)
    clean_text = sanitize_str(textAnswer, 200) if textAnswer is not None else ""
    return await services.ai.handle_voice_answer(playerId, audio_bytes, media_type, clean_text)


@router.post("/api/player/test-stt")
async def api_player_test_stt(
    audio: UploadFile = File(...),
    category: str = Form(""),
    services: ServiceContainer = Depends(get_services),
) -> TestSttResponse:
    audio_bytes, media_type = await _read_audio_upload(audio)
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Audio clip is empty")

    clean_category = sanitize_str(category, 120) or None

    async with services.runtime.state_lock:
        with services.runtime.open_session() as db:
            sess = ensure_session(db)
            stt_model = (
                sess.ai_stt_model
                if sess.ai_stt_model in STT_MODEL_OPTIONS
                else DEFAULT_STT_MODEL
            )

    t0 = time.monotonic()
    try:
        stt_res = await ai_llm.transcribe_audio(
            audio_bytes,
            media_type,
            model=stt_model,
            category=clean_category,
        )
    except Exception as exc:
        elapsed_ms = int(round((time.monotonic() - t0) * 1000))
        return TestSttResponse(
            ok=False,
            model=stt_model,
            latencyMs=elapsed_ms,
            error=f"{type(exc).__name__}: {exc}",
        )

    elapsed_ms = int(round((time.monotonic() - t0) * 1000))
    return TestSttResponse(
        ok=True,
        model=stt_model,
        transcript=stt_res.transcript.strip(),
        intelligible=bool(stt_res.intelligible),
        latencyMs=elapsed_ms,
    )


@router.get("/api/ai/tts")
async def api_ai_tts(
    clueText: str | None = None,
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> Response:
    return services.ai.get_tts_audio(db, clue_text=clueText)
