# -*- coding: utf-8 -*-
"""Chống quá tải: request có API key được ưu tiên, request công khai bị giới hạn.

Lớp ASGI thuần (chỉ dùng thư viện chuẩn), chặn trước khi chạm threadpool/SQLite.
Trạng thái nằm trong RAM của một tiến trình.
"""
from __future__ import annotations

import os
import secrets
import time
from collections import OrderedDict

_MAX_TRACKED_IPS = 10_000


def _env(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, default))
    except ValueError:
        return default


class _Bucket:
    """Token bucket: nạp `rate` token mỗi giây, tối đa `burst`."""

    def __init__(self, rate: float, burst: float, now: float):
        self.rate, self.burst, self.tokens, self.ts = rate, burst, burst, now

    def take(self, now: float) -> bool:
        self.tokens = min(self.burst, self.tokens + (now - self.ts) * self.rate)
        self.ts = now
        if self.tokens < 1:
            return False
        self.tokens -= 1
        return True


class ProtectionMiddleware:
    def __init__(self, app, api_key: str, clock=time.monotonic):
        self.app = app
        self.api_key = api_key.encode()
        self.clock = clock
        now = clock()
        self.ip_rate = _env("RL_IP_PER_SEC", 2)
        self.ip_burst = _env("RL_IP_BURST", 40)
        self.anon_all = _Bucket(_env("RL_ANON_PER_SEC", 20), _env("RL_ANON_BURST", 60), now)
        self.edge_all = _Bucket(_env("RL_EDGE_PER_SEC", 10), _env("RL_EDGE_BURST", 40), now)
        self.max_public = int(_env("RL_PUBLIC_CONCURRENCY", 6))
        self.bad_key_limit = int(_env("RL_BAD_KEY_LIMIT", 10))
        self.ban_seconds = _env("RL_BAN_SECONDS", 600)
        # Chỉ tin header IP khi đứng sau proxy tự ghi đè header đó (Render/Cloudflare).
        default_header = "cf-connecting-ip" if os.getenv("RENDER") else ""
        self.ip_header = os.getenv("TRUSTED_IP_HEADER", default_header).lower().encode()
        self.public_active = 0
        self.ips: OrderedDict[str, dict] = OrderedDict()

    def _ip_state(self, ip: str, now: float) -> dict:
        state = self.ips.get(ip)
        if state is None:
            state = {"bucket": _Bucket(self.ip_rate, self.ip_burst, now),
                     "bad": 0, "bad_since": now, "banned_until": 0.0}
            self.ips[ip] = state
            if len(self.ips) > _MAX_TRACKED_IPS:
                self.ips.popitem(last=False)
        else:
            self.ips.move_to_end(ip)
        return state

    async def _reject(self, send, status: int, detail: str, retry: int = 0):
        body = ('{"detail":"%s"}' % detail).encode()
        headers = [(b"content-type", b"application/json"),
                   (b"content-length", str(len(body)).encode()),
                   (b"cache-control", b"no-store")]
        if retry:
            headers.append((b"retry-after", str(retry).encode()))
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope, receive, send):
        # OPTIONS: preflight CORS của tài khoản đăng nhập không mang key.
        # /api/health: không chặn để Render không tưởng nhầm service bị lỗi.
        if scope["type"] != "http" or scope.get("method") == "OPTIONS" or scope.get("path") == "/api/health":
            return await self.app(scope, receive, send)

        headers = dict(scope.get("headers", []))
        key = headers.get(b"x-api-key", b"")
        valid = bool(self.api_key) and secrets.compare_digest(key, self.api_key)
        edge = valid and headers.get(b"x-client-class") == b"public"

        # Luồng ưu tiên: bạn (đã nhập key) và EA MT5 không bao giờ bị giới hạn.
        if valid and not edge:
            return await self.app(scope, receive, send)

        now = self.clock()
        if not edge:
            ip = headers.get(self.ip_header, b"").decode("latin-1") if self.ip_header else ""
            ip = ip or (scope.get("client") or ("unknown",))[0]
            state = self._ip_state(ip, now)
            if now < state["banned_until"]:
                return await self._reject(send, 429, "blocked", int(state["banned_until"] - now) + 1)
            if key:  # sai API key: chặn dò key
                if now - state["bad_since"] > 300:
                    state["bad"], state["bad_since"] = 0, now
                state["bad"] += 1
                if state["bad"] >= self.bad_key_limit:
                    state["banned_until"] = now + self.ban_seconds
            if not state["bucket"].take(now):
                return await self._reject(send, 429, "too_many_requests", 5)
            # Mọi API ghi đều cần key: từ chối ngay, không đọc body.
            if scope.get("method") not in ("GET", "HEAD"):
                return await self._reject(send, 401, "api_key_required")

        if not (self.edge_all if edge else self.anon_all).take(now):
            return await self._reject(send, 429, "too_many_requests", 5)
        if self.public_active >= self.max_public:
            return await self._reject(send, 503, "server_busy", 2)
        self.public_active += 1
        try:
            await self.app(scope, receive, send)
        finally:
            self.public_active -= 1
