"""
Local Wi-Fi IPv4 detection and unified Cloudflare Quick Tunnel launcher.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import os
import re
import select as _select
import shutil
import socket
import subprocess
import threading
import time
import urllib.parse
from typing import IO

from backend.config import NetworkUrls

logger = logging.getLogger(__name__)

_TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")
_REGISTERED_MARKER = "registered tunnel connection"
_REGISTRATION_TIMEOUT_S = 8.0
_DNS_TIMEOUT_S = 10.0
_DNS_POLL_INTERVAL_S = 0.5
_LOCAL_DNS_WARM_TIMEOUT_S = 2.0


def _has_ip_record(output: str) -> bool:
    for line in output.splitlines():
        candidate = line.strip()
        if not candidate:
            continue
        try:
            ipaddress.ip_address(candidate)
            return True
        except ValueError:
            continue
    return False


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

    def __init__(
        self,
        port: int,
        timeout_s: float = 25.0,
        registration_timeout_s: float = _REGISTRATION_TIMEOUT_S,
        dns_timeout_s: float = _DNS_TIMEOUT_S,
        dns_poll_interval_s: float = _DNS_POLL_INTERVAL_S,
        local_dns_warm_timeout_s: float = _LOCAL_DNS_WARM_TIMEOUT_S,
    ) -> None:
        self.port = port
        self.timeout_s = timeout_s
        self.registration_timeout_s = registration_timeout_s
        self.dns_timeout_s = dns_timeout_s
        self.dns_poll_interval_s = dns_poll_interval_s
        self.local_dns_warm_timeout_s = local_dns_warm_timeout_s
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

    def _resolve_local_dns(self, hostname: str) -> bool:
        try:
            socket.getaddrinfo(hostname, 443)
            return True
        except OSError:
            return False

    def _wait_for_dns(self, url: str) -> bool:
        hostname = urllib.parse.urlparse(url).hostname
        if not hostname:
            return False

        dig_bin = shutil.which("dig")
        deadline = time.monotonic() + self.dns_timeout_s

        while True:
            remaining = deadline - time.monotonic()
            dig_failed = False

            if dig_bin is not None:
                try:
                    res = subprocess.run(
                        [dig_bin, "+short", "@1.1.1.1", hostname],
                        capture_output=True,
                        text=True,
                        timeout=min(2.0, max(0.2, remaining)),
                    )
                except FileNotFoundError:
                    dig_bin = None
                    dig_failed = True
                except (OSError, subprocess.SubprocessError):
                    dig_failed = True
                else:
                    if res.returncode != 0:
                        dig_failed = True
                    elif _has_ip_record(res.stdout):
                        warm_deadline = time.monotonic() + self.local_dns_warm_timeout_s
                        while True:
                            if self._resolve_local_dns(hostname):
                                return True
                            warm_remaining = warm_deadline - time.monotonic()
                            if warm_remaining <= 0:
                                logger.warning(
                                    "Cloudflare tunnel DNS resolved at 1.1.1.1 for %s, "
                                    "but local OS DNS warm-up timed out after %.1fs.",
                                    hostname,
                                    self.local_dns_warm_timeout_s,
                                )
                                return False
                            time.sleep(min(self.dns_poll_interval_s, warm_remaining))

            if (dig_bin is None or dig_failed) and self._resolve_local_dns(hostname):
                return True

            remaining = deadline - time.monotonic()
            if remaining <= 0:
                logger.warning(
                    "Timed out waiting for Cloudflare tunnel DNS propagation for %s "
                    "after %.1fs; continuing startup.",
                    hostname,
                    self.dns_timeout_s,
                )
                return False
            time.sleep(min(self.dns_poll_interval_s, remaining))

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
        registered = False
        url_deadline = time.monotonic() + self.timeout_s
        reg_deadline: float | None = None
        while True:
            current_deadline = (
                reg_deadline if found_url is not None and reg_deadline is not None else url_deadline
            )
            remaining = current_deadline - time.monotonic()
            if remaining <= 0:
                break
            try:
                raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
            except asyncio.TimeoutError:
                break
            if not raw_line:
                break
            line = raw_line.decode("utf-8", errors="ignore")
            if found_url is None:
                match = _TRYCLOUDFLARE_RE.search(line)
                if match:
                    found_url = match.group(0)
                    if _REGISTERED_MARKER in line.lower():
                        registered = True
                        break
                    reg_deadline = min(url_deadline, time.monotonic() + self.registration_timeout_s)
            elif _REGISTERED_MARKER in line.lower():
                registered = True
                break

        if not found_url:
            await self.stop_async()
            raise RuntimeError(
                "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
            )

        if not registered:
            logger.warning(
                "Cloudflare Quick Tunnel URL %s printed, but tunnel registration confirmation "
                "was not seen before timeout; proceeding with DNS check.",
                found_url,
            )

        async def _drain_tunnel_output(stream: asyncio.StreamReader) -> None:
            try:
                while await stream.readline():
                    pass
            except Exception:
                pass

        asyncio.create_task(_drain_tunnel_output(proc.stdout))
        await asyncio.to_thread(self._wait_for_dns, found_url)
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
        registered = False
        buf = b""
        url_deadline = time.monotonic() + self.timeout_s
        reg_deadline: float | None = None
        while not registered:
            current_deadline = (
                reg_deadline if found_url is not None and reg_deadline is not None else url_deadline
            )
            remaining = current_deadline - time.monotonic()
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
                if found_url is None:
                    match = _TRYCLOUDFLARE_RE.search(line)
                    if match:
                        found_url = match.group(0)
                        reg_deadline = min(
                            url_deadline, time.monotonic() + self.registration_timeout_s
                        )
                if found_url is not None and _REGISTERED_MARKER in line.lower():
                    registered = True
                    break
            if not registered and buf:
                partial_line = buf.decode("utf-8", errors="ignore")
                if found_url is None:
                    partial_match = _TRYCLOUDFLARE_RE.search(partial_line)
                    if partial_match:
                        found_url = partial_match.group(0)
                        reg_deadline = min(
                            url_deadline, time.monotonic() + self.registration_timeout_s
                        )
                if found_url is not None and _REGISTERED_MARKER in partial_line.lower():
                    registered = True

        if not found_url:
            self.stop_sync()
            raise RuntimeError(
                "Timed out waiting for Cloudflare Quick Tunnel URL (check internet connection)."
            )

        if not registered:
            logger.warning(
                "Cloudflare Quick Tunnel URL %s printed, but tunnel registration confirmation "
                "was not seen before timeout; proceeding with DNS check.",
                found_url,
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
        self._wait_for_dns(found_url)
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
