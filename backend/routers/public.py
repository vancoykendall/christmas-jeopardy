"""Public read-only state, schema, and QR endpoints."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal

import qrcode
import qrcode.constants
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlmodel import Session

from backend.deps import ServiceContainer, get_db, get_services
from backend.schemas.api import QrMatrixResponse, SchemaResponse
from backend.schemas.deck_migration import CURRENT_SCHEMA_VERSION, JSON_SCHEMA
from backend.schemas.state import GameSnapshot

router = APIRouter()


@router.get("/api/state", response_model=GameSnapshot)
async def api_public_state(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> JSONResponse:
    snap = services.snapshots.build_single(db, include_secrets=False)
    return JSONResponse(snap.model_dump(), headers={"Cache-Control": "no-store"})


@router.get("/api/host/state", response_model=GameSnapshot)
async def api_host_state(
    db: Session = Depends(get_db),
    services: ServiceContainer = Depends(get_services),
) -> JSONResponse:
    snap = services.snapshots.build_single(db, include_secrets=True)
    return JSONResponse(snap.model_dump(), headers={"Cache-Control": "no-store"})


@router.get("/api/schema")
async def api_get_schema() -> SchemaResponse:
    return SchemaResponse(schemaVersion=CURRENT_SCHEMA_VERSION, schema_definition=JSON_SCHEMA)


@lru_cache(maxsize=8)
def _build_qr_matrix(url: str) -> tuple[tuple[bool, ...], ...]:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=1,
        border=0,
    )
    qr.add_data(url)
    qr.make(fit=True)
    return tuple(tuple(bool(cell) for cell in row) for row in qr.get_matrix())


@router.get("/api/qr")
async def api_get_qr(
    target: Literal["buzzer", "host"] = "buzzer",
    services: ServiceContainer = Depends(get_services),
) -> QrMatrixResponse:
    """Dynamically generates a high-error-correction (H, 30%) QR matrix for the live Wi-Fi buzzer or host URL."""
    net = services.runtime.network
    url = net.host_url if target == "host" else net.buzzer_url
    cached = _build_qr_matrix(url)
    matrix: list[list[bool]] = [list(row) for row in cached]
    return QrMatrixResponse(url=url, size=len(matrix), matrix=matrix)
