import asyncio

from protection import ProtectionMiddleware

KEY = "k" * 32


async def ok_app(scope, receive, send):
    await send({"type": "http.response.start", "status": 200, "headers": []})


def call(mw, key="", method="GET", path="/api/x", ip="1.1.1.1", edge=False):
    headers = [(b"x-api-key", key.encode())] if key else []
    if edge:
        headers.append((b"x-client-class", b"public"))
    out = []

    async def send(message):
        out.append(message)

    scope = {"type": "http", "method": method, "path": path, "headers": headers, "client": (ip, 1)}
    asyncio.run(mw(scope, None, send))
    return out[0]["status"]


def make():
    return ProtectionMiddleware(ok_app, KEY, clock=lambda: 100.0)


def test_flood_is_limited_but_owner_is_not():
    mw = make()
    assert 429 in [call(mw) for _ in range(200)]
    assert all(call(mw, KEY) == 200 for _ in range(500))


def test_many_ips_hit_global_limit():
    mw = make()
    codes = [call(mw, ip=f"10.0.{i // 250}.{i % 250}") for i in range(500)]
    assert codes.count(200) == 60


def test_edge_public_is_limited():
    mw = make()
    assert [call(mw, KEY, edge=True) for _ in range(100)].count(200) == 40
    assert call(mw, KEY) == 200


def test_wrong_key_gets_banned_owner_same_ip_still_works():
    mw = make()
    for _ in range(10):
        call(mw, "wrong")
    assert call(mw) == 429
    assert call(mw, KEY) == 200


def test_anonymous_write_rejected_preflight_and_health_pass():
    mw = make()
    assert call(mw, method="POST") == 401
    assert call(mw, method="OPTIONS") == 200
    assert call(mw, path="/api/health") == 200


def test_public_concurrency_cap():
    mw = make()
    mw.public_active = mw.max_public
    assert call(mw) == 503
    assert call(mw, KEY) == 200
