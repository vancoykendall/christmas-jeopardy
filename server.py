#!/usr/bin/env python3
"""
Christmas Jeopardy Local Wi-Fi Server — thin ASGI & CLI entrypoint.

Preserves:
  - `uv run python server.py [--reload | --manual-reload] [--no-tunnel] [--port PORT]`
  - `uvicorn server:app --reload`
  - `scripts/export_openapi.py`
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
import threading
import time
from pathlib import Path

import uvicorn

from backend.app import create_app
from backend.config import AppSettings
from backend.logging_setup import build_uvicorn_log_config
from backend.network import CloudflareTunnel, resolve_network_urls
from backend.runtime.container import AppRuntime

app = create_app()


class _NoSignalUvicornServer(uvicorn.Server):
    """Allows running two uvicorn listeners concurrently in one asyncio loop."""

    def install_signal_handlers(self) -> None:
        pass


def _print_banner(
    *,
    mode_label: str,
    wifi_iface: str,
    wifi_ip: str,
    port: int,
    board_url: str,
    host_url: str,
    buzzer_url: str,
    tunnel_url: str | None,
    reload_mode: bool = False,
    manual_reload: bool = False,
) -> None:
    print("")
    print(f"🎄 Christmas Jeopardy Server is LIVE ({mode_label})")
    print("---------------------------------------------------------------------------")
    print(f"  Interface : {wifi_iface} ({wifi_ip})")
    if tunnel_url:
        print(f"  HTTPS URL : {tunnel_url}")
        print(f"  Local TV  : http://127.0.0.1:{port}/")
    print(f"  TV Board  : {board_url}")
    print(f"  Host Desk : {host_url}")
    print(f"  Phones    : {buzzer_url}")
    print("---------------------------------------------------------------------------")
    if manual_reload:
        print("  Manual Reload: type 'r' + Enter in this terminal (or touch .reload_watch/trigger.py)")
        print("  Press Ctrl+C to stop.")
    elif reload_mode:
        print("  Watching *.py for changes · Press Ctrl+C to stop.")
    else:
        print("  Press Ctrl+C to stop the server and close the port.")
    print("")


async def serve_local_only(*, port: int, use_tunnel: bool = True) -> None:
    runtime: AppRuntime = app.state.runtime
    runtime.settings.port = port
    runtime.network = resolve_network_urls(
        port, public_url=runtime.settings.public_url, detect_network=True
    )

    tunnel: CloudflareTunnel | None = None
    tunnel_url: str | None = None
    if use_tunnel:
        print("☁️  Starting Cloudflare Quick Tunnel for trusted HTTPS phone mic access...")
        tunnel = CloudflareTunnel(port)
        try:
            tunnel_url = await tunnel.start_async()
            runtime.network.set_public_base_url(tunnel_url)
        except RuntimeError as exc:
            print(f"⚠️  {exc} — falling back to Local Wi-Fi HTTP.", file=sys.stderr)
            tunnel = None

    net = runtime.network
    hosts = [net.wifi_ip, "127.0.0.1"] if net.wifi_ip != "127.0.0.1" else ["127.0.0.1"]
    uvicorn_log_config = build_uvicorn_log_config()
    servers = [
        _NoSignalUvicornServer(
            uvicorn.Config(
                app,
                host=h,
                port=port,
                lifespan="on" if idx == 0 else "off",
                log_level="info",
                access_log=True,
                log_config=uvicorn_log_config,
            )
        )
        for idx, h in enumerate(hosts)
    ]

    mode_label = (
        "FastAPI + SQLite · Cloudflare HTTPS Tunnel"
        if tunnel_url
        else "FastAPI + SQLite · Local Wi-Fi Only"
    )
    _print_banner(
        mode_label=mode_label,
        wifi_iface=net.wifi_iface,
        wifi_ip=net.wifi_ip,
        port=port,
        board_url=net.board_url,
        host_url=net.host_url,
        buzzer_url=net.buzzer_url,
        tunnel_url=tunnel_url,
    )

    try:
        await asyncio.gather(*(srv.serve() for srv in servers))
    except (KeyboardInterrupt, asyncio.CancelledError):
        for srv in servers:
            srv.should_exit = True
    finally:
        if tunnel is not None:
            await tunnel.stop_async()


def _start_manual_reload_listener(trigger_file: Path) -> None:
    """Listen on stdin and write a timestamp to trigger_file when the user requests a reload."""

    def _listen() -> None:
        print("Manual reload ready — type 'r' + Enter to reload", flush=True)
        while True:
            try:
                line = sys.stdin.readline()
            except (EOFError, OSError, ValueError):
                break
            if line == "":
                break
            if line.strip().lower() in ("r", "reload"):
                trigger_file.write_text(f"# reload {time.time_ns()}\n", encoding="utf-8")
                print("🔄 Triggering manual reload (Cloudflare URL unchanged)...", flush=True)

    thread = threading.Thread(target=_listen, name="manual-reload-listener", daemon=True)
    thread.start()


def _run_with_reload(*, port: int, use_tunnel: bool, manual_only: bool = False) -> None:
    settings = AppSettings.from_env()
    net = resolve_network_urls(port, public_url=settings.public_url, detect_network=True)
    tunnel: CloudflareTunnel | None = None
    tunnel_url: str | None = None

    if use_tunnel:
        print("☁️  Starting Cloudflare Quick Tunnel (persists across Python hot reloads)...")
        tunnel = CloudflareTunnel(port)
        try:
            tunnel_url = tunnel.start_sync()
            net.set_public_base_url(tunnel_url)
            os.environ["PUBLIC_URL"] = tunnel_url
            os.environ["CLOUDFLARE_TUNNEL"] = "0"
        except RuntimeError as exc:
            print(f"⚠️  {exc} — falling back to Local Wi-Fi HTTP.", file=sys.stderr)
            tunnel = None

    os.environ["PORT"] = str(port)
    if manual_only:
        mode_label = (
            "FastAPI + SQLite · Manual Reload + Cloudflare HTTPS Tunnel"
            if tunnel_url
            else "FastAPI + SQLite · Manual Reload (Local Wi-Fi Only)"
        )
    else:
        mode_label = (
            "FastAPI + SQLite · Hot Reload + Cloudflare HTTPS Tunnel"
            if tunnel_url
            else "FastAPI + SQLite · Hot Reload (Local Wi-Fi Only)"
        )
    _print_banner(
        mode_label=mode_label,
        wifi_iface=net.wifi_iface,
        wifi_ip=net.wifi_ip,
        port=port,
        board_url=net.board_url,
        host_url=net.host_url,
        buzzer_url=net.buzzer_url,
        tunnel_url=tunnel_url,
        reload_mode=not manual_only,
        manual_reload=manual_only,
    )

    if manual_only:
        watch_dir = settings.base_dir / ".reload_watch"
        watch_dir.mkdir(exist_ok=True)
        trigger_file = watch_dir / "trigger.py"
        trigger_file.write_text(f"# reload {time.time_ns()}\n", encoding="utf-8")
        if sys.stdin and sys.stdin.isatty():
            _start_manual_reload_listener(trigger_file)
        reload_dirs = [str(watch_dir)]
        reload_includes = ["trigger.py"]
        reload_excludes: list[str] = []
    else:
        reload_dirs = [str(settings.base_dir)]
        reload_includes = ["*.py"]
        reload_excludes = ["frontend/*", ".venv/*", "alembic/*", "__pycache__/*"]

    bind_host = "127.0.0.1" if tunnel_url else "0.0.0.0"
    try:
        uvicorn.run(
            "server:app",
            host=bind_host,
            port=port,
            reload=True,
            reload_dirs=reload_dirs,
            reload_includes=reload_includes,
            reload_excludes=reload_excludes,
            log_level="info",
            access_log=True,
            log_config=build_uvicorn_log_config(),
        )
    finally:
        if tunnel is not None:
            tunnel.stop_sync()


def main() -> None:
    env_tunnel = os.environ.get("CLOUDFLARE_TUNNEL", "").strip().lower()
    default_tunnel = env_tunnel not in ("0", "false", "no", "off")
    default_port = int(os.environ.get("PORT", "3030"))
    parser = argparse.ArgumentParser(description="Christmas Jeopardy Server")
    parser.add_argument(
        "--no-tunnel",
        action="store_true",
        default=False,
        help="Disable the automatic Cloudflare Quick Tunnel and run on Local Wi-Fi HTTP only.",
    )
    parser.add_argument(
        "--reload",
        "-r",
        action="store_true",
        default=False,
        help="Enable Python hot reloading on *.py edits (keeps Cloudflare Tunnel URL alive across reloads).",
    )
    parser.add_argument(
        "--manual-reload",
        "-m",
        action="store_true",
        default=False,
        help=(
            "Keep Cloudflare Tunnel URL alive across reloads and reload only on demand "
            "when you type 'r' + Enter (or touch .reload_watch/trigger.py). "
            "Takes precedence over --reload."
        ),
    )
    parser.add_argument(
        "--port",
        type=int,
        default=default_port,
        help=f"Port to listen on (default: {default_port}).",
    )
    args = parser.parse_args()
    use_tunnel = default_tunnel and not args.no_tunnel
    try:
        if args.manual_reload:
            _run_with_reload(port=args.port, use_tunnel=use_tunnel, manual_only=True)
        elif args.reload:
            _run_with_reload(port=args.port, use_tunnel=use_tunnel, manual_only=False)
        else:
            asyncio.run(serve_local_only(port=args.port, use_tunnel=use_tunnel))
    except KeyboardInterrupt:
        print("\nStopping server...")


if __name__ == "__main__":
    main()
