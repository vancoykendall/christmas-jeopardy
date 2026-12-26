"""
Logging configuration, secret redaction filter, uvicorn log formatting,
and outbound httpx / httpx2 duration timing hook.
"""

from __future__ import annotations

import copy
import importlib
import logging
import os
import re
import time
from collections.abc import Awaitable, Callable
from typing import cast

import uvicorn.config


class RedactSecretsFilter(logging.Filter):
    """Ensure API keys or ?key= query params are never printed in HTTP/app logs."""

    _KEY_PARAM_RE = re.compile(r"([?&]key=)[^&\s\"']+", re.IGNORECASE)

    def filter(self, record: logging.LogRecord) -> bool:
        api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        msg = record.getMessage()
        redacted = self._KEY_PARAM_RE.sub(r"\1REDACTED", msg)
        if api_key and api_key.strip():
            redacted = redacted.replace(api_key.strip(), "REDACTED")
        if redacted != msg:
            record.msg = redacted
            record.args = ()
        return True


_LOG_FORMAT = "%(asctime)s.%(msecs)03d [%(levelname)s] %(name)s: %(message)s"
_LOG_DATEFMT = "%H:%M:%S"
_OUTBOUND_HTTP_WRAPPED = False


def sanitize_url_for_log(raw_url: str) -> str:
    redacted = RedactSecretsFilter._KEY_PARAM_RE.sub(r"\1REDACTED", raw_url)
    api_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
    if api_key and api_key.strip():
        redacted = redacted.replace(api_key.strip(), "REDACTED")
    return redacted


def build_uvicorn_log_config() -> dict[str, object]:
    config = copy.deepcopy(uvicorn.config.LOGGING_CONFIG)
    formatters = config.get("formatters")
    if isinstance(formatters, dict):
        default_fmt = formatters.get("default")
        if isinstance(default_fmt, dict):
            default_fmt["fmt"] = _LOG_FORMAT
            default_fmt["datefmt"] = _LOG_DATEFMT
        access_fmt = formatters.get("access")
        if isinstance(access_fmt, dict):
            access_fmt["fmt"] = (
                '%(asctime)s.%(msecs)03d [%(levelname)s] %(name)s: %(client_addr)s - "%(request_line)s" %(status_code)s'
            )
            access_fmt["datefmt"] = _LOG_DATEFMT
    config["root"] = {"handlers": ["default"], "level": "INFO"}
    return cast(dict[str, object], config)


def attach_redact_filter_to_loggers() -> None:
    redact_filter = RedactSecretsFilter()
    for logger_name in ("", "uvicorn", "uvicorn.error", "uvicorn.access"):
        target = logging.getLogger(logger_name)
        for handler in target.handlers:
            if not any(isinstance(f, RedactSecretsFilter) for f in handler.filters):
                handler.addFilter(redact_filter)


def install_outbound_http_timing_logger() -> None:
    """Wrap httpx2 / httpx AsyncHTTPTransport to log outbound HTTP method, sanitized URL, status, and duration."""
    global _OUTBOUND_HTTP_WRAPPED
    if _OUTBOUND_HTTP_WRAPPED:
        return
    _OUTBOUND_HTTP_WRAPPED = True
    outbound_logger = logging.getLogger("jeopardy.http")
    outbound_logger.setLevel(logging.INFO)

    for mod_name in ("httpx2", "httpx"):
        try:
            mod = importlib.import_module(mod_name)
        except ImportError:
            continue
        transport_cls = getattr(mod, "AsyncHTTPTransport", None)
        orig_handler = getattr(transport_cls, "handle_async_request", None)
        if transport_cls is None or orig_handler is None:
            continue
        if getattr(orig_handler, "_jeopardy_timed", False):
            continue

        def _make_wrapper(
            fn: Callable[..., Awaitable[object]],
        ) -> Callable[..., Awaitable[object]]:
            async def _timed_handle_async_request(self: object, request: object) -> object:
                method = str(getattr(request, "method", "?"))
                url = sanitize_url_for_log(str(getattr(request, "url", "")))
                started = time.perf_counter()
                try:
                    response = await fn(self, request)
                except Exception as exc:
                    elapsed_ms = int(round((time.perf_counter() - started) * 1000))
                    outbound_logger.warning(
                        "Outbound HTTP %s %s -> ERROR (%s) (%dms)",
                        method,
                        url,
                        type(exc).__name__,
                        elapsed_ms,
                    )
                    raise
                elapsed_ms = int(round((time.perf_counter() - started) * 1000))
                status_code = getattr(response, "status_code", "?")
                outbound_logger.info(
                    "Outbound HTTP %s %s -> %s (%dms)",
                    method,
                    url,
                    status_code,
                    elapsed_ms,
                )
                return response

            setattr(_timed_handle_async_request, "_jeopardy_timed", True)
            return _timed_handle_async_request

        setattr(transport_cls, "handle_async_request", _make_wrapper(orig_handler))


def configure_logging() -> logging.Logger:
    root = logging.getLogger()
    formatter = logging.Formatter(_LOG_FORMAT, datefmt=_LOG_DATEFMT)
    if not root.handlers:
        logging.basicConfig(
            level=logging.INFO,
            format=_LOG_FORMAT,
            datefmt=_LOG_DATEFMT,
        )
    else:
        for handler in root.handlers:
            handler.setFormatter(formatter)
    attach_redact_filter_to_loggers()
    for name in (
        "httpx",
        "httpx2",
        "google_genai",
        "google_genai.models",
        "uvicorn.access",
        "uvicorn.error",
        "jeopardy",
        "jeopardy.ai",
        "jeopardy.http",
    ):
        logging.getLogger(name).setLevel(logging.INFO)
    install_outbound_http_timing_logger()
    return logging.getLogger("jeopardy")
