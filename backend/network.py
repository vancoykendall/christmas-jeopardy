"""
Local Wi-Fi IPv4 detection and unified Cloudflare Quick Tunnel launcher.
"""

from __future__ import annotations

import asyncio
import os
import re
import select as _select
import shutil
import socket
import subprocess
import threading
import time
from typing import IO

from backend.config import NetworkUrls

_TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


def is_private_ipv4(ip: str | None) -> bool:
    if not ip:
        return False
    clean = ip.replace("::ffff:", "")
    if clean in ("127.0.0.1", "::1"):
        return True
    if clean.startswith("192.168.") or clean.startswith("10."):
        return True
    m = re.match(r"^172\.(\d+)\.", clean)
    if m:
        return 16 <= int(m.group(1)) <= 31
    return False


def detect_wifi_ipv4() -> tuple[str, str]:
    for iface in ("en0", "en1"):
        try:
            out = subprocess.check_output(
                ["ipconfig", "getifaddr", iface],
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
            if out and is_private_ipv4(out):
                return iface, out
        except Exception:
            pass
    try:
        out = subprocess.check_output(["ifconfig", "en0"], text=True, stderr=subprocess.DEVNULL)
        m = re.search(r"\binet (\d+\.\d+\.\d+\.\d+)\b", out)
        if m and is_private_ipv4(m.group(1)):
            return "en0", m.group(1)
    except Exception:
        pass
    for probe_ip in ("1.1.1.1", "192.168.1.1", "10.0.0.1"):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                s.connect((probe_ip, 80))
                ip = str(s.getsockname()[0])
            finally:
                s.close()
            if is_private_ipv4(ip):
                return "wifi", ip
        except Exception:
            pass
    return "loopback", "127.0.0.1"


def resolve_network_urls(
    port: int,
    *,
    public_url: str = "",
    detect_network: bool = True,
) -> NetworkUrls:
    if detect_network:
        wifi_iface, wifi_ip = detect_wifi_ipv4()
    else:
        wifi_iface, wifi_ip = "loopback", "127.0.0.1"
    clean_public = public_url.strip().rstrip("/")
    if clean_public:
        return NetworkUrls(
            wifi_iface=wifi_iface,
            wifi_ip=wifi_ip,
            port=port,
            tunnel_active=True,
            board_url=f"{clean_public}/",
            host_url=f"{clean_public}/host",
            buzzer_url=f"{clean_public}/buzzer",
        )
    return NetworkUrls(
        wifi_iface=wifi_iface,
        wifi_ip=wifi_ip,
        port=port,
        tunnel_active=False,
        board_url=f"http://{wifi_ip}:{port}/",
        host_url=f"http://{wifi_ip}:{port}/host",
        buzzer_url=f"http://{wifi_ip}:{port}/buzzer",
    )


class CloudflareTunnel:
    """Unified Cloudflare Quick Tunnel manager for async and sync (--reload) server modes."""

    def __init__(self, port: int, timeout_s: float = 15.0) -> None:
        self.port = port
        self.timeout_s = timeout_s
        self.url: str | None = None
        self._async_proc: asyncio.subprocess.Process | None = None
        self._sync_proc: subprocess.Popen[bytes] | None = None

    @staticmethod
    def _find_binary() -> str:
        binary = shutil.which("cloudflared")
        if not binary:
            raise RuntimeError(
                "cloudflared is not installed. Install it with: brew install cloudflared"
            )
        return binary

    async def start_async(self) -> str:
        binary = self._find_binary()
        proc = await asyncio.create_subprocess_exec(
            binary,
            "tunnel",
            "--url",
            f"http://127.0.0.1:{self.port}",
            "--no-autoupdate",
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        self._async_proc = proc
        assert proc.stdout is not None
        found_url: str | None = None
        deadline = time.monotonic() + self.timeout_s
        while time.monotonic() < deadline:
            remaining = max(0.1, deadline - time.monotonic())
            try:
                raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
            except asyncio.TimeoutError:
                break
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="ignore")
            match = _TRYCLOUDFLARE_RE.search(line)
            if match:
                found_url = match.group(0)
                break

        if not found_url:
            await self.stop_async()
            raise RuntimeError(
                "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
            )

        async def _drain_tunnel_output(stream: asyncio.StreamReader) -> None:
            try:
                while await stream.readline():
                    pass
            except Exception:
                pass

        asyncio.create_task(_drain_tunnel_output(proc.stdout))
        self.url = found_url
        return found_url

    async def stop_async(self) -> None:
        proc = self._async_proc
        self._async_proc = None
        if proc is not None and proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                proc.kill()

    def start_sync(self) -> str:
        binary = self._find_binary()
        proc = subprocess.Popen(
            [binary, "tunnel", "--url", f"http://127.0.0.1:{self.port}", "--no-autoupdate"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            bufsize=0,
        )
        self._sync_proc = proc
        assert proc.stdout is not None
        fd = proc.stdout.fileno()
        found_url: str | None = None
        buf = b""
        deadline = time.monotonic() + self.timeout_s
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            ready, _, _ = _select.select([fd], [], [], remaining)
            if not ready:
                break
            chunk = os.read(fd, 4096)
            if not chunk:
                break
            buf += chunk
            while b"\n" in buf:
                raw_line, buf = buf.split(b"\n", 1)
                line = raw_line.decode("utf-8", errors="ignore")
                match = _TRYCLOUDFLARE_RE.search(line)
                if match:
                    found_url = match.group(0)
                    break
            if found_url:
                break
            partial_match = _TRYCLOUDFLARE_RE.search(buf.decode("utf-8", errors="ignore"))
            if partial_match:
                found_url = partial_match.group(0)
                break

        if not found_url:
            self.stop_sync()
            raise RuntimeError(
                "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
            )

        def _drain_stdout(stream: IO[bytes]) -> None:
            try:
                while stream.read(4096):
                    pass
            except Exception:
                pass

        threading.Thread(
            target=_drain_stdout,
            args=(proc.stdout,),
            name="cloudflared-stdout-drain",
            daemon=True,
        ).start()
        self.url = found_url
        return found_url

    def stop_sync(self) -> None:
        proc = self._sync_proc
        self._sync_proc = None
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                proc.kill()
