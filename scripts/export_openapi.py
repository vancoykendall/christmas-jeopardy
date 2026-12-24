#!/usr/bin/env python3
"""Export the FastAPI OpenAPI schema to frontend/openapi.json for TypeScript codegen."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import server  # noqa: E402


def main() -> None:
    out_path = ROOT / "frontend" / "openapi.json"
    schema = server.app.openapi()
    out_path.write_text(json.dumps(schema, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path} ({len(schema['paths'])} paths, {len(schema['components']['schemas'])} schemas)")


if __name__ == "__main__":
    main()
