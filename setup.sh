#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

START_SERVER=false
for arg in "$@"; do
  case "$arg" in
    --start|-s) START_SERVER=true ;;
    --help|-h)
      echo "Usage: ./setup.sh [--start]"
      echo "  Installs Python (via uv) and frontend dependencies, then builds frontend/dist."
      echo "  Pass --start (-s) to launch the server right after setup."
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help)" >&2
      exit 1
      ;;
  esac
done

echo "==> Checking uv..."
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  echo "uv not found — installing via official Astral installer..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
fi
uv --version

echo "==> Checking Node.js / npm..."
if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm (Node.js) is required to build the React frontend." >&2
  echo "Install Node.js from https://nodejs.org (or on macOS: brew install node), then re-run ./setup.sh." >&2
  exit 1
fi
node --version

echo "==> Installing Python dependencies (uv sync)..."
uv sync

echo "==> Installing frontend dependencies..."
if [ -f "$ROOT_DIR/frontend/package-lock.json" ]; then
  npm --prefix "$ROOT_DIR/frontend" ci
else
  npm --prefix "$ROOT_DIR/frontend" install
fi

echo "==> Building frontend bundle (frontend/dist)..."
npm --prefix "$ROOT_DIR/frontend" run build

echo ""
echo "Setup complete!"
if [ "$START_SERVER" = true ]; then
  echo "==> Starting Christmas Jeopardy server..."
  exec uv run server.py
else
  echo "Run the game anytime with:"
  echo "  uv run server.py"
  echo "(Or pass ./setup.sh --start to build and launch in one step.)"
fi
