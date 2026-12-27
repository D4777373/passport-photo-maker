"""Single-process admission control and browser-facing security headers."""
import asyncio
from collections import deque
from dataclasses import dataclass
import math
import os
import threading
import time

from starlette.datastructures import Headers, MutableHeaders
from starlette.formparsers import MultiPartException
from starlette.responses import JSONResponse

MAX_BODY_BYTES = 33 * 1024 * 1024  # 32 MiB photo plus bounded multipart overhead
UPLOAD_TIMEOUT_SECONDS = 30


def env_int(name, default, minimum, maximum):
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        raise RuntimeError(f"{name} must be an integer") from None
    if not minimum <= value <= maximum:
        raise RuntimeError(f"{name} must be between {minimum} and {maximum}")
    return value


@dataclass(frozen=True)
class Policy:
    limit: int = 5
    window: int = 600
    rest: int = 10
    max_clients: int = 4096


def policy_from_env():
    return Policy(
        limit=env_int("PASSPORT_JOB_LIMIT", 5, 1, 100),
        window=env_int("PASSPORT_WINDOW_SECONDS", 600, 10, 86400),
        rest=env_int("PASSPORT_REST_SECONDS", 10, 0, 300),
    )


class AdmissionGate:
    """One active request globally and a bounded rolling window per client IP."""
    def __init__(self, policy=None, clock=time.monotonic):
        self.policy = policy or policy_from_env()
        self.clock = clock
        self.lock = threading.Lock()
        self.hits = {}
        self.busy = False
        self.rest_until = 0.0

    def _prune(self, now):
        for key, timestamps in list(self.hits.items()):
            while timestamps and timestamps[0] <= now - self.policy.window:
                timestamps.popleft()
            if not timestamps:
                del self.hits[key]

    def _snapshot(self, client, now):
        hits = self.hits.get(client, ())
        remaining = max(0, self.policy.limit - len(hits))
        quota_wait = max(0, math.ceil(hits[0] + self.policy.window - now)) if not remaining else 0
        cooldown = max(0, math.ceil(self.rest_until - now))
        capacity = client not in self.hits and len(self.hits) >= self.policy.max_clients
        reason = ("quota" if quota_wait else "busy" if self.busy else
                  "cooldown" if cooldown else "capacity" if capacity else "ready")
        wait = quota_wait if reason == "quota" else 2 if reason == "busy" else cooldown if reason == "cooldown" else 10 if capacity else 0
        return {"limit": self.policy.limit, "remaining": remaining, "window_seconds": self.policy.window,
                "rest_seconds": self.policy.rest, "retry_after": wait, "reason": reason,
                "available": reason == "ready"}

    def snapshot(self, client):
        with self.lock:
            now = self.clock()
            self._prune(now)
            return self._snapshot(client, now)

    def admit(self, client):
        with self.lock:
            now = self.clock()
            self._prune(now)
            decision = self._snapshot(client, now)
            if not decision["available"]:
                return False, decision
            self.hits.setdefault(client, deque()).append(now)
            self.busy = True
            return True, self._snapshot(client, now)

    def release(self, used_inference):
        with self.lock:
            self.busy = False
            if used_inference:
                self.rest_until = self.clock() + self.policy.rest


def client_key(scope):
    # Uvicorn supplies the peer, or a trusted proxy-derived peer if explicitly
    # configured. Never parse X-Forwarded-For directly in this application.
    client = scope.get("client")
    return client[0] if client else "unknown"


REASONS = {
    "quota": "Processing limit reached. Wait until your allowance resets.",
    "busy": "The server is processing another photo. Please wait.",
    "cooldown": "The server is taking a short break. Please wait.",
    "capacity": "The server is temporarily at capacity. Please try again later.",
}


class SecurityMiddleware:
    """Reject abusive requests before multipart parsing; attach security headers."""
    def __init__(self, app, gate):
        self.app = app
        self.gate = gate

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        receive_error_status = None

        async def secure_send(message):
            if message["type"] == "http.response.start":
                if receive_error_status and message["status"] == 400:
                    message["status"] = receive_error_status
                response = MutableHeaders(scope=message)
                response["X-Content-Type-Options"] = "nosniff"
                response["X-Frame-Options"] = "DENY"
                response["Referrer-Policy"] = "no-referrer"
                response["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
                response["Cross-Origin-Resource-Policy"] = "same-origin"
                response["Content-Security-Policy"] = (
                    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                    "img-src 'self' blob: data:; connect-src 'self'; font-src 'self'; "
                    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
                )
                if scope["path"] == "/" or scope["path"].startswith("/api/"):
                    response["Cache-Control"] = "no-store"
                if scope["path"].startswith("/api/") or scope["path"] == "/static/index.html":
                    response["X-Robots-Tag"] = "noindex"
                if scope.get("scheme") == "https":
                    response["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        async def reject(status, detail, extra=None, retry=None):
            payload = {"detail": detail}
            if extra is not None:
                payload["limits"] = extra
            response_headers = {"Retry-After": str(max(1, retry))} if retry else {}
            await JSONResponse(payload, status_code=status, headers=response_headers)(scope, receive, secure_send)

        if scope["method"] != "POST" or scope["path"] != "/api/process":
            await self.app(scope, receive, secure_send)
            return

        # Browser cross-site forms cannot supply the required custom header.
        # This is CSRF defense, not authentication; non-browser clients can set it.
        expected_origin = f"{scope.get('scheme', 'http')}://{headers.get('host', '')}"
        if (headers.get("x-photo-request") != "1" or
            headers.get("sec-fetch-site") == "cross-site" or
            (headers.get("origin") is not None and headers["origin"] != expected_origin)):
            await reject(403, "Request origin is not permitted.")
            return
        if not headers.get("content-type", "").lower().startswith("multipart/form-data;"):
            await reject(415, "Send a multipart photo upload.")
            return
        sizes = headers.getlist("content-length")
        if sizes:
            if len(sizes) != 1 or not sizes[0].isascii() or not sizes[0].isdigit() or len(sizes[0]) > 12:
                await reject(400, "Invalid request size.")
                return
            if int(sizes[0]) > MAX_BODY_BYTES:
                await reject(413, "Upload request exceeds 33 MiB.")
                return

        admitted, decision = self.gate.admit(client_key(scope))
        if not admitted:
            await reject(429 if decision["reason"] == "quota" else 503,
                         REASONS[decision["reason"]], decision, decision["retry_after"])
            return
        scope.setdefault("state", {})["inference_started"] = False
        size = 0
        deadline = time.monotonic() + UPLOAD_TIMEOUT_SECONDS

        async def bounded_receive():
            nonlocal size, receive_error_status
            try:
                message = await asyncio.wait_for(receive(), timeout=max(.001, deadline - time.monotonic()))
            except asyncio.TimeoutError:
                receive_error_status = 408
                # The multipart parser closes temporary files on MultiPartException.
                raise MultiPartException("Upload timed out. Please try a smaller photo.") from None
            if message["type"] == "http.request":
                size += len(message.get("body", b""))
                if size > MAX_BODY_BYTES:
                    receive_error_status = 413
                    raise MultiPartException("Upload request exceeds 33 MiB.")
            return message

        try:
            await self.app(scope, bounded_receive, secure_send)
        finally:
            self.gate.release(scope["state"].get("inference_started", False))
