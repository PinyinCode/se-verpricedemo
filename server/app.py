# -*- coding: utf-8 -*-
"""Forex AI bridge API."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator, model_validator

from protection import ProtectionMiddleware

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.getenv("FOREX_DB_PATH", str(BASE_DIR / "forex_demo.db")))
API_KEY = os.getenv("FOREX_API_KEY", "").strip()
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID", "").strip()
STALE_SECONDS = int(os.getenv("SIGNAL_STALE_SECONDS", "300"))
CLOSE_REQUEST_TTL = int(os.getenv("CLOSE_REQUEST_TTL_SECONDS", "45"))
SLTP_REQUEST_TTL = int(os.getenv("SLTP_REQUEST_TTL_SECONDS", "60"))
PENDING_MODIFY_TTL = int(os.getenv("PENDING_MODIFY_TTL_SECONDS", "60"))

_db_lock = threading.Lock()
_conn: sqlite3.Connection | None = None
_recently_acked: dict[str, float] = {}
_ACK_COOLDOWN = 10.0
_account_refresh_lock = threading.Lock()
_account_refresh_pending = False
# Đổi khi server khởi động lại (dữ liệu có thể đã mất) hoặc khi web bấm "Lấy dữ liệu MT5".
_BOOT_ID = secrets.token_hex(6)
_resync_seq = 0
_GMT7 = timezone(timedelta(hours=7))

_ticks_lock = threading.Lock()
_latest_ticks: dict[str, dict] = {}
_tick_subscribers_lock = threading.Lock()
_tick_subscribers: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]]] = {}
_last_candle_prune_ts: dict[tuple[str, str], float] = {}
_candle_cache_lock = threading.RLock()
_candle_cache: dict[tuple[str, str], list[dict]] = {}
_CANDLE_CACHE_MAX = 2000


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        _conn = conn
    return _conn


@contextmanager
def db():
    with _db_lock:
        conn = _get_conn()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def _ensure_candles_ask_column(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(candles)").fetchall()}
    if "ask" not in cols:
        conn.execute("ALTER TABLE candles ADD COLUMN ask REAL")


def _ensure_today_signal_columns(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(today_signals)").fetchall()}
    additions = {
        "score": "REAL NOT NULL DEFAULT 0",
        "strength": "TEXT NOT NULL DEFAULT ''",
        "strong_threshold": "REAL NOT NULL DEFAULT 0",
        "rsi_diff": "REAL NOT NULL DEFAULT 0",
        "volume_ratio": "REAL NOT NULL DEFAULT 0",
        "rejection_score": "REAL NOT NULL DEFAULT 0",
        "trend_bonus": "INTEGER NOT NULL DEFAULT 0",
        "distance_bars": "INTEGER NOT NULL DEFAULT 0",
        "current_rsi": "REAL NOT NULL DEFAULT 0",
    }
    for name, definition in additions.items():
        if name not in cols:
            conn.execute(f"ALTER TABLE today_signals ADD COLUMN {name} {definition}")


def _ensure_history_close_price_column(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(real_history)").fetchall()}
    if "close_price" not in cols:
        conn.execute("ALTER TABLE real_history ADD COLUMN close_price REAL NOT NULL DEFAULT 0")


def init_db() -> None:
    with db() as conn:
        conn.execute("""
        CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            auto_trade_enabled INTEGER NOT NULL DEFAULT 1,
            trailing_enabled INTEGER NOT NULL DEFAULT 1,
            breakeven_enabled INTEGER NOT NULL DEFAULT 1,
            news_filter_enabled INTEGER NOT NULL DEFAULT 1,
            news_block_before_min INTEGER NOT NULL DEFAULT 3,
            news_block_after_min INTEGER NOT NULL DEFAULT 3,
            news_events_json TEXT NOT NULL DEFAULT '[]',
            time_filter_enabled INTEGER NOT NULL DEFAULT 1,
            emergency_stop INTEGER NOT NULL DEFAULT 0,
            emergency_close_all INTEGER NOT NULL DEFAULT 0,
            telegram_notifications_enabled INTEGER NOT NULL DEFAULT 1,
            risk_money REAL NOT NULL DEFAULT 25,
            max_positions INTEGER NOT NULL DEFAULT 5,
            reward_risk_ratio REAL NOT NULL DEFAULT 2.0,
            risk_tolerance_pct REAL NOT NULL DEFAULT 0.25,
            commission_fallback REAL NOT NULL DEFAULT 0,
            spread_buffer_points INTEGER NOT NULL DEFAULT 0,
            trailing_trigger_rr REAL NOT NULL DEFAULT 1.0,
            trailing_lock_rr REAL NOT NULL DEFAULT 0.5,
            breakeven_trigger_rr REAL NOT NULL DEFAULT 1.0,
            trailing_mode TEXT NOT NULL DEFAULT 'dynamic',
            trading_start_hour INTEGER NOT NULL DEFAULT 7,
            trading_end_hour INTEGER NOT NULL DEFAULT 23,
            updated_at TEXT,
            updated_by TEXT
        )
        """)
        conn.execute("INSERT OR IGNORE INTO settings(id, updated_at, updated_by) VALUES(1, ?, 'system')", (utc_now(),))

        conn.execute("""
        CREATE TABLE IF NOT EXISTS signals (
            id TEXT PRIMARY KEY,
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL,
            direction TEXT NOT NULL,
            order_type TEXT NOT NULL DEFAULT 'MARKET',
            entry REAL NOT NULL,
            sl REAL NOT NULL,
            tp REAL NOT NULL DEFAULT 0,
            score REAL NOT NULL DEFAULT 0,
            risk_money REAL NOT NULL DEFAULT 25,
            requested_lot REAL NOT NULL DEFAULT 0,
            source TEXT NOT NULL DEFAULT 'api',
            status TEXT NOT NULL DEFAULT 'logged',
            created_at TEXT NOT NULL,
            claimed_by TEXT,
            claimed_at TEXT,
            ack_at TEXT,
            ack_status TEXT,
            ack_message TEXT
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS mt5_account_items (
            id TEXT PRIMARY KEY,
            ticket TEXT,
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL DEFAULT 'MT5',
            direction TEXT NOT NULL,
            entry REAL NOT NULL,
            sl REAL NOT NULL DEFAULT 0,
            tp REAL NOT NULL DEFAULT 0,
            volume REAL NOT NULL,
            profit REAL NOT NULL DEFAULT 0,
            opened_at REAL NOT NULL DEFAULT 0,
            is_pending INTEGER NOT NULL DEFAULT 0,
            order_type TEXT NOT NULL DEFAULT '',
            magic INTEGER NOT NULL DEFAULT 0,
            comment TEXT NOT NULL DEFAULT '',
            source TEXT NOT NULL DEFAULT 'MT5_EXTERNAL',
            updated_at TEXT NOT NULL
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS mt5_account_info (
            account_id TEXT PRIMARY KEY,
            login INTEGER NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            server TEXT NOT NULL DEFAULT '',
            broker TEXT NOT NULL DEFAULT '',
            currency TEXT NOT NULL DEFAULT 'USD',
            leverage INTEGER NOT NULL DEFAULT 0,
            account_mode TEXT NOT NULL DEFAULT 'DEMO',
            trade_allowed INTEGER NOT NULL DEFAULT 1,
            expert_allowed INTEGER NOT NULL DEFAULT 1,
            balance REAL NOT NULL DEFAULT 0,
            equity REAL NOT NULL DEFAULT 0,
            margin REAL NOT NULL DEFAULT 0,
            free_margin REAL NOT NULL DEFAULT 0,
            margin_level REAL NOT NULL DEFAULT 0,
            profit REAL NOT NULL DEFAULT 0,
            positions_count INTEGER NOT NULL DEFAULT 0,
            orders_count INTEGER NOT NULL DEFAULT 0,
            source_timestamp INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS close_requests (
            request_id TEXT PRIMARY KEY,
            position_id TEXT,
            ticket TEXT,
            symbol TEXT,
            direction TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            acked_at TEXT,
            ok INTEGER,
            message TEXT,
            kind TEXT NOT NULL DEFAULT 'close',
            is_pending INTEGER NOT NULL DEFAULT 0,
            order_type TEXT NOT NULL DEFAULT 'MARKET'
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS sltp_requests (
            request_id TEXT PRIMARY KEY,
            ticket TEXT NOT NULL,
            symbol TEXT NOT NULL,
            old_sl REAL NOT NULL DEFAULT 0,
            old_tp REAL NOT NULL DEFAULT 0,
            new_sl REAL NOT NULL DEFAULT 0,
            new_tp REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            acked_at TEXT,
            ok INTEGER,
            message TEXT
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS pending_modify_requests (
            request_id TEXT PRIMARY KEY,
            ticket TEXT NOT NULL,
            symbol TEXT NOT NULL,
            order_type TEXT NOT NULL DEFAULT '',
            old_entry REAL NOT NULL DEFAULT 0,
            old_sl REAL NOT NULL DEFAULT 0,
            old_tp REAL NOT NULL DEFAULT 0,
            new_entry REAL NOT NULL DEFAULT 0,
            new_sl REAL NOT NULL DEFAULT 0,
            new_tp REAL NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            acked_at TEXT,
            ok INTEGER,
            message TEXT
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS real_history (
            id TEXT PRIMARY KEY,
            ticket TEXT,
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL DEFAULT '—',
            direction TEXT NOT NULL,
            entry REAL NOT NULL DEFAULT 0,
            sl REAL NOT NULL DEFAULT 0,
            tp REAL NOT NULL DEFAULT 0,
            volume REAL NOT NULL,
            profit REAL NOT NULL,
            outcome TEXT NOT NULL DEFAULT 'CLOSED',
            opened_at REAL NOT NULL DEFAULT 0,
            closed_at REAL NOT NULL,
            updated_at TEXT NOT NULL
        )
        """)
        _ensure_history_close_price_column(conn)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS heartbeats (
            component TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            details TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS scan_status (
            component TEXT PRIMARY KEY,
            symbols_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS today_signals (
            signal_key TEXT PRIMARY KEY,
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL,
            direction TEXT NOT NULL,
            divergence TEXT NOT NULL,
            signal_type TEXT NOT NULL,
            signal_time INTEGER NOT NULL,
            price1 REAL NOT NULL DEFAULT 0,
            price2 REAL NOT NULL DEFAULT 0,
            rsi1 REAL NOT NULL DEFAULT 0,
            rsi2 REAL NOT NULL DEFAULT 0,
            time1 INTEGER NOT NULL DEFAULT 0,
            time2 INTEGER NOT NULL DEFAULT 0,
            score REAL NOT NULL DEFAULT 0,
            strength TEXT NOT NULL DEFAULT '',
            strong_threshold REAL NOT NULL DEFAULT 0,
            rsi_diff REAL NOT NULL DEFAULT 0,
            volume_ratio REAL NOT NULL DEFAULT 0,
            rejection_score REAL NOT NULL DEFAULT 0,
            trend_bonus INTEGER NOT NULL DEFAULT 0,
            distance_bars INTEGER NOT NULL DEFAULT 0,
            current_rsi REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        )
        """)
        _ensure_today_signal_columns(conn)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS candles (
            symbol TEXT NOT NULL,
            timeframe TEXT NOT NULL,
            candle_time INTEGER NOT NULL,
            open REAL NOT NULL,
            high REAL NOT NULL,
            low REAL NOT NULL,
            close REAL NOT NULL,
            volume REAL NOT NULL DEFAULT 0,
            digits INTEGER NOT NULL DEFAULT 5,
            tick_size REAL NOT NULL DEFAULT 0.00001,
            tick_value REAL NOT NULL DEFAULT 0,
            volume_min REAL NOT NULL DEFAULT 0,
            volume_max REAL NOT NULL DEFAULT 0,
            volume_step REAL NOT NULL DEFAULT 0,
            ask REAL,
            PRIMARY KEY (symbol, timeframe, candle_time)
        )
        """)
        _ensure_candles_ask_column(conn)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS symbol_commissions (
            account_id TEXT NOT NULL,
            symbol TEXT NOT NULL,
            commission_per_lot REAL NOT NULL DEFAULT 0,
            swap_long REAL NOT NULL DEFAULT 0,
            swap_short REAL NOT NULL DEFAULT 0,
            contract_size REAL NOT NULL DEFAULT 0,
            tick_value REAL NOT NULL DEFAULT 0,
            point_size REAL NOT NULL DEFAULT 0.00001,
            source_updated_at INTEGER NOT NULL DEFAULT 0,
            received_at TEXT NOT NULL,
            PRIMARY KEY (account_id, symbol)
        )
        """)

        conn.execute("""
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            message TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
        """)


def _parse_news_timestamp(raw_time: object) -> float | None:
    if raw_time is None:
        return None
    if isinstance(raw_time, (int, float)):
        return float(raw_time)
    s = str(raw_time).strip()
    if not s:
        return None
    if s.isdigit():
        return float(s)
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"):
            try:
                dt = datetime.strptime(s, fmt)
                break
            except ValueError:
                dt = None
        if dt is None:
            return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=_GMT7)
    return dt.timestamp()


def evaluate_news_filter(settings_dict: dict, now_ts: float | None = None, symbol: str | None = None) -> dict:
    enabled = bool(settings_dict.get("news_filter_enabled", True))
    before_min = max(0, int(settings_dict.get("news_block_before_min", 3)))
    after_min = max(0, int(settings_dict.get("news_block_after_min", 3)))
    before_sec = before_min * 60
    after_sec = after_min * 60

    raw_events = settings_dict.get("news_events_json", "[]")
    try:
        events = json.loads(raw_events) if isinstance(raw_events, str) else (raw_events or [])
        if not isinstance(events, list):
            events = []
    except Exception:
        events = []

    # Tin tự động đồng bộ: chỉ áp cho cặp có tiền tệ liên quan (symbol=None thì áp tất cả)
    events = list(events) + _auto_news_events(settings_dict, symbol)

    if not enabled:
        return {
            "blocked": False,
            "reason": None,
            "before_min": before_min,
            "after_min": after_min,
            "active_event": None,
        }

    if now_ts is None:
        now_ts = datetime.now(timezone.utc).timestamp()

    for ev in events:
        if not isinstance(ev, dict):
            continue
        ev_ts = _parse_news_timestamp(ev.get("time") or ev.get("timestamp") or ev.get("date"))
        if ev_ts is None:
            continue
        window_start = ev_ts - before_sec
        window_end = ev_ts + after_sec
        if window_start <= now_ts <= window_end:
            title = str(ev.get("title") or ev.get("name") or ev.get("event") or "News Event").strip()
            currency = str(ev.get("currency") or "").strip()
            label = f"{currency} {title}".strip() if currency else title
            return {
                "blocked": True,
                "reason": "news_window_3m",
                "detail": f"Chặn tin (-{before_min}m / +{after_min}m): {label}",
                "before_min": before_min,
                "after_min": after_min,
                "active_event": {
                    "title": title,
                    "currency": currency,
                    "event_time": ev_ts,
                    "blocked_from": window_start,
                    "blocked_until": window_end,
                },
            }

    return {
        "blocked": False,
        "reason": None,
        "detail": None,
        "before_min": before_min,
        "after_min": after_min,
        "active_event": None,
    }


# ===== Lịch kinh tế Finance Calendar (Free Developer) =====
# API key chỉ nằm trong biến môi trường Render: FC_API_KEY.
# Gói Free chỉ hỗ trợ UTC hôm nay đến hôm nay+6, tối đa 20 sự kiện.
FC_API_KEY = os.getenv("FC_API_KEY", "").strip()
FC_CALENDAR_URL = "https://www.financecalendar.com/wp-json/fc/v1/calendar"
FC_ATTRIBUTION = {
    "source": "Finance Calendar",
    "url": "https://www.financecalendar.com",
}
NEWS_SYNC_HOUR = 0
NEWS_SYNC_MINUTE = 5
NEWS_STALE_SEC = 36 * 3600
NEWS_MAX_ATTEMPTS_PER_DAY = 3      # dùng chung: lịch 00:05 + gọi bù + bấm tay
NEWS_RETRY_INTERVAL_SEC = 10 * 60
NEWS_MANUAL_COOLDOWN_SEC = 30      # chống bấm đúp nút "Đồng bộ ngay"
_news_feed_lock = threading.Lock()
_news_feed: dict = {
    "events": [], "synced_at": 0.0, "status": "Chưa đồng bộ",
    "ok": False, "source": "Finance Calendar",
    "attribution": FC_ATTRIBUTION, "window_from": None, "window_to": None,
    "last_error": "",
}
_news_stop = threading.Event()
_news_sync_mutex = threading.Lock()   # chặn 2 luồng (vòng lặp + trang settings) cùng gọi API một lúc


def _symbol_currencies(symbol: str | None) -> set[str] | None:
    """EURUSD -> {EUR, USD}; XAUUSD -> {XAU, USD}; mã không nhận dạng thì áp mọi tin."""
    if not symbol:
        return None
    letters = re.sub(r"[^A-Za-z0-9]", "", symbol).upper()
    if len(letters) >= 6 and letters[:6].isalpha():
        return {letters[:3], letters[3:6]}
    return None


def _auto_news_events(settings_dict: dict, symbol: str | None) -> list[dict]:
    if not settings_dict.get("news_auto_sync_enabled"):
        return []
    allowed = {"High", "Medium"} if settings_dict.get("news_impact_filter") == "High+Medium" else {"High"}
    currencies = _symbol_currencies(symbol)
    with _news_feed_lock:
        feed = list(_news_feed["events"])
    return [
        {"time": int(e["ts"]), "title": e["title"], "currency": e["currency"]}
        for e in feed
        if e.get("ts") is not None
        and e["impact"] in allowed
        and (currencies is None or e["currency"] in currencies)
    ]


def _finance_calendar_currency(country: object) -> str:
    code = str(country or "").strip().upper()
    mapping = {
        "US": "USD", "GB": "GBP", "UK": "GBP", "EU": "EUR",
        "DE": "EUR", "FR": "EUR", "IT": "EUR", "ES": "EUR",
        "JP": "JPY", "CA": "CAD", "AU": "AUD", "NZ": "NZD",
        "CH": "CHF", "CN": "CNY", "HK": "HKD", "NO": "NOK",
        "SE": "SEK", "IN": "INR", "KR": "KRW", "MY": "MYR",
    }
    return mapping.get(code, code if len(code) == 3 else "")


def _parse_news_feed(raw: object) -> list[dict]:
    rows = raw.get("events", []) if isinstance(raw, dict) else raw
    out: list[dict] = []
    if not isinstance(rows, list):
        return out
    for ev in rows:
        if not isinstance(ev, dict):
            continue
        impact = str(ev.get("impact") or "").strip().title()
        if impact != "High":
            continue
        currency = _finance_calendar_currency(ev.get("country") or ev.get("currency"))
        if not currency:
            continue
        release_at = ev.get("release_at_utc")
        ts = _parse_news_timestamp(release_at) if release_at else None
        # Finance Calendar có thể trả lịch chỉ có ngày; tuyệt đối không tự gán 00:00.
        date_only = str(ev.get("date") or "").strip()
        if ts is None and not date_only:
            continue
        out.append({
            "id": str(ev.get("id") or ev.get("series_code") or ""),
            "ts": ts,
            "date": date_only,
            "currency": currency,
            "impact": impact,
            "title": str(ev.get("name") or ev.get("title") or "Economic event").strip()[:120],
            "time_precision": ev.get("time_precision"),
            "all_day": bool(ev.get("all_day")),
            "source_url": ev.get("source_url") or ev.get("url"),
        })
    out.sort(key=lambda e: (e["ts"] if e["ts"] is not None else float("inf"), e["date"], e["title"]))
    return out[:20]


def _fetch_finance_calendar(from_date: str, to_date: str) -> dict:
    if not FC_API_KEY:
        raise RuntimeError("Thiếu biến môi trường FC_API_KEY trên Render")
    from urllib.parse import urlencode
    # Free Developer chỉ hỗ trợ country/impact và date narrowing.
    # Lấy tối đa 20 sự kiện; lọc currency và đổi timezone ở phía server.
    query = urlencode({
        "from": from_date,
        "to": to_date,
        "impact": "high",
        "limit": 20,
    })
    request = Request(
        f"{FC_CALENDAR_URL}?{query}",
        headers={
            "X-API-Key": FC_API_KEY,
            "User-Agent": "ForexAI-NewsCalendar/1.0",
            "Accept": "application/json",
        },
    )
    with urlopen(request, timeout=20) as response:
        payload = json.loads(response.read(1_000_000).decode("utf-8"))
    if not isinstance(payload, dict) or not isinstance(payload.get("events"), list):
        raise ValueError("Finance Calendar trả dữ liệu không đúng định dạng")
    return payload


def _fc_window() -> tuple[str, str]:
    """Cửa sổ gói Free tính theo NGÀY UTC (hôm nay UTC .. +6). Dùng ngày GMT+7 sẽ vượt cửa sổ
    khi chạy trong 00:00-07:00 GMT+7 (lúc đó ngày UTC còn lùi 1 ngày) -> nguồn trả HTTP 403."""
    utc_today = datetime.now(timezone.utc).date()
    return utc_today.isoformat(), (utc_today + timedelta(days=6)).isoformat()


def _news_feed_info() -> dict:
    with _news_feed_lock:
        info = {k: v for k, v in _news_feed.items() if k != "events"}
        info["count"] = len(_news_feed["events"])
    age = time.time() - info["synced_at"] if info["synced_at"] else None
    info["synced_at_iso"] = datetime.fromtimestamp(info["synced_at"], timezone.utc).isoformat() if info["synced_at"] else None
    info["stale"] = age is None or age > NEWS_STALE_SEC
    # Dữ liệu đã được lấy trong ngày GMT+7 hiện tại chưa (UI dùng để tự chờ/cập nhật lại).
    info["today_synced"] = bool(info["synced_at"]) and (
        datetime.fromtimestamp(info["synced_at"], _GMT7).date() == datetime.now(_GMT7).date()
    )
    return info


def sync_news_feed(mode: str = "scheduled", reset_quota: bool = False) -> dict:
    if not _news_sync_mutex.acquire(blocking=False):
        return {"ok": False, "skipped": True, "reason": "sync_in_progress"}
    try:
        return _sync_news_feed_impl(mode, reset_quota=(reset_quota and mode == "manual"))
    finally:
        _news_sync_mutex.release()


def _news_catchup_if_needed() -> None:
    """Bù lịch tin ngay khi có người mở trang/gọi cache mà hôm nay chưa đồng bộ (server vừa ngủ dậy)."""
    now_local = datetime.now(_GMT7)
    if now_local.weekday() >= 5 or (now_local.hour, now_local.minute) < (NEWS_SYNC_HOUR, NEWS_SYNC_MINUTE):
        return
    if _news_feed_info().get("today_synced"):
        return
    threading.Thread(target=lambda: sync_news_feed(mode="scheduled"), name="news-catchup", daemon=True).start()


def _sync_news_feed_impl(mode: str = "scheduled", reset_quota: bool = False) -> dict:
    # Tối đa 3 request/ngày GMT+7, tính chung cả gọi bù và lịch 00:05.
    now_local = datetime.now(_GMT7)
    local_day = now_local.date().isoformat()
    if now_local.weekday() >= 5 and mode != "manual":
        return {"ok": False, "skipped": True, "reason": "weekend"}
    if mode not in ("scheduled", "backfill", "manual"):
        return {"ok": False, "skipped": True, "reason": "invalid_mode"}
    if mode == "scheduled" and (now_local.hour, now_local.minute) < (NEWS_SYNC_HOUR, NEWS_SYNC_MINUTE):
        return {"ok": False, "skipped": True, "reason": "before_schedule"}
    if mode == "backfill":
        with _news_feed_lock:
            if _news_feed["synced_at"] > 0:
                return {"ok": True, "skipped": True, "reason": "cache_already_initialized"}

    now_ts = time.time()
    with db() as conn:
        row = conn.execute(
            "SELECT last_attempt_date, attempt_count, last_attempt_ts, last_success_date "
            "FROM news_sync_state WHERE id=1"
        ).fetchone()
        attempts = int(row["attempt_count"] or 0) if row and row["last_attempt_date"] == local_day else 0
        last_attempt_ts = float(row["last_attempt_ts"] or 0) if row and row["last_attempt_date"] == local_day else 0
        last_success_date = str(row["last_success_date"] or "") if row else ""

        if reset_quota:
            # Người dùng chủ động đặt lại lượt hôm nay (khi các lượt trước chỉ là lần thử lỗi).
            attempts = 0
            last_attempt_ts = 0
            conn.execute("UPDATE news_sync_state SET attempt_count=0, last_attempt_ts=0 WHERE id=1")

        if attempts >= NEWS_MAX_ATTEMPTS_PER_DAY:
            return {"ok": False, "skipped": True, "reason": "daily_limit_reached",
                    "attempts_today": attempts, "max_attempts_per_day": NEWS_MAX_ATTEMPTS_PER_DAY}
        if mode == "scheduled" and last_success_date == local_day:
            return {"ok": True, "skipped": True, "reason": "already_synced_today", "attempts_today": attempts}
        cooldown = NEWS_MANUAL_COOLDOWN_SEC if mode == "manual" else NEWS_RETRY_INTERVAL_SEC
        if last_attempt_ts and now_ts - last_attempt_ts < cooldown:
            return {
                "ok": False, "skipped": True, "reason": "retry_cooldown",
                "attempts_today": attempts, "max_attempts_per_day": NEWS_MAX_ATTEMPTS_PER_DAY,
                "retry_in_seconds": int(cooldown - (now_ts - last_attempt_ts)),
            }

        attempts += 1
        conn.execute(
            "INSERT INTO news_sync_state(id,last_attempt_date,attempt_count,last_attempt_ts,last_success_date) "
            "VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
            "last_attempt_date=excluded.last_attempt_date,attempt_count=excluded.attempt_count,"
            "last_attempt_ts=excluded.last_attempt_ts",
            (local_day, attempts, now_ts, last_success_date),
        )
    _fs_persist_async("news_quota")   # lưu lượt gọi ngay trước khi gọi API, restart cũng không mất

    from_date, to_date = _fc_window()
    try:
        payload = _fetch_finance_calendar(from_date, to_date)
        events = _parse_news_feed(payload)
        now = time.time()
        with _news_feed_lock:
            _news_feed.update(
                events=events,
                synced_at=now,
                ok=True,
                status=f"Finance Calendar: {len(events)} tin High (đỏ)",
                source="Finance Calendar",
                attribution=payload.get("attribution") or FC_ATTRIBUTION,
                window_from=payload.get("from") or from_date,
                window_to=payload.get("to") or to_date,
                truncated=bool(payload.get("truncated")),
                more_on_paid_plans=int(payload.get("more_on_paid_plans") or 0),
                last_error="",
            )
        with db() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO news_feed(id, events_json, synced_at) VALUES(1, ?, ?)",
                (json.dumps(events, ensure_ascii=False), now),
            )
            conn.execute("UPDATE news_sync_state SET last_success_date=? WHERE id=1", (local_day,))
            conn.execute(
                "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
                ("news_synced", f"Finance Calendar: {len(events)} tin High (đỏ)", utc_now()),
            )
        _fs_persist_async("news")
        _fs_persist_async("news_quota")   # cập nhật last_success_date
        return {
            "ok": True, "count": len(events), "from": from_date, "to": to_date,
            "mode": mode, "attempts_today": attempts, "max_attempts_per_day": NEWS_MAX_ATTEMPTS_PER_DAY,
        }
    except HTTPError as exc:
        try:
            body = exc.read(2048).decode("utf-8", errors="replace").replace("\n", " ").strip()
        except Exception:
            body = ""
        message = f"Finance Calendar HTTP {exc.code}" + (f": {body[:200]}" if body else "")
        refund = exc.code >= 500            # lỗi phía nguồn tin, không tính lượt
    except Exception as exc:
        message = f"{type(exc).__name__}: {str(exc)[:180]}"
        # Lỗi mạng/timeout/thiếu key (chưa lấy được dữ liệu từ API) không tính vào hạn mức 3 lần/ngày.
        refund = isinstance(exc, (OSError, TimeoutError, RuntimeError))
    else:
        refund = False
    if refund:
        if True:
            with db() as conn:
                conn.execute(
                    "UPDATE news_sync_state SET attempt_count=MAX(attempt_count-1,0) "
                    "WHERE id=1 AND last_attempt_date=?", (local_day,),
                )
            attempts = max(attempts - 1, 0)
            _fs_persist_async("news_quota")
    with _news_feed_lock:
        _news_feed["ok"] = False
        _news_feed["last_error"] = message
        _news_feed["status"] = f"Lỗi đồng bộ: {message} (giữ cache cũ)"
    print(f"[NEWS] {message}; attempt {attempts}/{NEWS_MAX_ATTEMPTS_PER_DAY} ({mode})")
    return {"ok": False, "error": message, "mode": mode, "attempts_today": attempts, "max_attempts_per_day": NEWS_MAX_ATTEMPTS_PER_DAY}


def _load_news_feed_from_db() -> None:
    try:
        with db() as conn:
            row = conn.execute("SELECT events_json, synced_at FROM news_feed WHERE id=1").fetchone()
        if row:
            events = json.loads(row["events_json"])
            if isinstance(events, list):
                with _news_feed_lock:
                    _news_feed.update(
                        events=events,
                        synced_at=float(row["synced_at"]),
                        ok=True,
                        status="Cache Finance Calendar đã lưu",
                    )
    except Exception as exc:
        print(f"[NEWS] load failed: {type(exc).__name__}")


def _news_sync_loop() -> None:
    # Cache chưa từng có dữ liệu: gọi bù ngay khi server khởi động.
    # Nếu lỗi, thử lại sau 15 phút; mọi request dùng chung hạn mức 3 lần/ngày.
    # Khi đã có cache, lịch đồng bộ thường ngày vẫn chạy lúc 00:05 GMT+7.
    _news_stop.wait(2)
    while not _news_stop.is_set():
        try:
            now_local = datetime.now(_GMT7)
            if now_local.weekday() < 5:
                with _news_feed_lock:
                    needs_backfill = _news_feed["synced_at"] <= 0
                mode = "backfill" if needs_backfill else "scheduled"
                if mode == "backfill" or (now_local.hour, now_local.minute) >= (NEWS_SYNC_HOUR, NEWS_SYNC_MINUTE):
                    result = sync_news_feed(mode=mode)
                    if result.get("ok") and not result.get("skipped"):
                        print(
                            f"[NEWS] {mode} sync ok: {result.get('count')} events "
                            f"(attempt {result.get('attempts_today')}/{NEWS_MAX_ATTEMPTS_PER_DAY})"
                        )
        except Exception as exc:
            print(f"[NEWS] sync loop error: {type(exc).__name__}")
        _news_stop.wait(20)


def _ensure_settings_news_columns(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(settings)").fetchall()}
    if "news_auto_sync_enabled" not in cols:
        conn.execute("ALTER TABLE settings ADD COLUMN news_auto_sync_enabled INTEGER NOT NULL DEFAULT 1")
    if "news_impact_filter" not in cols:
        conn.execute("ALTER TABLE settings ADD COLUMN news_impact_filter TEXT NOT NULL DEFAULT 'High'")
    conn.execute("CREATE TABLE IF NOT EXISTS news_feed (id INTEGER PRIMARY KEY CHECK (id = 1), events_json TEXT NOT NULL, synced_at REAL NOT NULL)")
    conn.execute(
        "CREATE TABLE IF NOT EXISTS news_sync_state ("
        "id INTEGER PRIMARY KEY CHECK (id = 1), last_attempt_date TEXT NOT NULL, "
        "attempt_count INTEGER NOT NULL DEFAULT 0, last_attempt_ts REAL NOT NULL DEFAULT 0, "
        "last_success_date TEXT NOT NULL DEFAULT '')"
    )
    state_cols = {row["name"] for row in conn.execute("PRAGMA table_info(news_sync_state)").fetchall()}
    if "attempt_count" not in state_cols:
        conn.execute("ALTER TABLE news_sync_state ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0")
    if "last_attempt_ts" not in state_cols:
        conn.execute("ALTER TABLE news_sync_state ADD COLUMN last_attempt_ts REAL NOT NULL DEFAULT 0")
    if "last_success_date" not in state_cols:
        conn.execute("ALTER TABLE news_sync_state ADD COLUMN last_success_date TEXT NOT NULL DEFAULT ''")
    # Tương thích DB cũ: lần gọi trong hôm nay được tính là 1 attempt.
    today_local = datetime.now(_GMT7).date().isoformat()
    conn.execute(
        "UPDATE news_sync_state SET attempt_count=1 "
        "WHERE last_attempt_date=? AND attempt_count=0",
        (today_local,),
    )
    cached = conn.execute("SELECT synced_at FROM news_feed WHERE id=1").fetchone()
    if cached:
        cached_day = datetime.fromtimestamp(float(cached["synced_at"]), _GMT7).date().isoformat()
        conn.execute(
            "UPDATE news_sync_state SET last_success_date=? "
            "WHERE id=1 AND last_success_date=''",
            (cached_day,),
        )
    
# ===== Lưu bền vững vào Firestore (đĩa Render bị xoá khi restart) =====
# Cần: gói firebase-admin trong requirements.txt + biến môi trường Render
# FIREBASE_SERVICE_ACCOUNT_JSON (nội dung file service account JSON) hoặc GOOGLE_APPLICATION_CREDENTIALS.
# Admin SDK bỏ qua Firestore rules nên không cần sửa rules; client web không đọc được 2 doc này.
# - system_data/server_settings : toàn bộ cấu hình trong bảng settings
# - system_data/server_news     : cache lịch tin Finance Calendar + ngày đồng bộ
# - system_data/server_news_quota: bộ đếm số lần gọi API tin hôm nay (không mất khi restart)
# Khởi động: khôi phục từ Firestore. Vận hành: chỉ ghi khi cấu hình đổi hoặc có tin mới.
FS_COLLECTION = "system_data"
FS_SETTINGS_DOC = "server_settings"
FS_NEWS_DOC = "server_news"
FS_NEWS_QUOTA_DOC = "server_news_quota"   # bộ đếm lượt gọi API tin trong ngày (GMT+7)
FS_READ_TIMEOUT = 15
_fs_lock = threading.Lock()
_fs_write_lock = threading.Lock()
_fs_client = None
_fs_unavailable = False
_fs_saved_hash: dict[str, str] = {}
_SETTINGS_HASH_IGNORE = {"updated_at", "updated_by"}


def _get_firestore():
    global _fs_client, _fs_unavailable
    if _fs_client is not None:
        return _fs_client
    if _fs_unavailable:
        return None
    with _fs_lock:
        if _fs_client is not None:
            return _fs_client
        if _fs_unavailable:
            return None
        raw = os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        if not raw and not os.getenv("GOOGLE_APPLICATION_CREDENTIALS", "").strip():
            _fs_unavailable = True
            print("[FIRESTORE] Chưa có FIREBASE_SERVICE_ACCOUNT_JSON: cấu hình/tin sẽ mất khi server restart")
            return None
        try:
            import firebase_admin
            from firebase_admin import credentials, firestore
            if not firebase_admin._apps:
                cred = credentials.Certificate(json.loads(raw)) if raw else credentials.ApplicationDefault()
                firebase_admin.initialize_app(cred)
            _fs_client = firestore.client()
        except Exception as exc:
            _fs_unavailable = True
            print(f"[FIRESTORE] Không khởi tạo được: {type(exc).__name__}: {str(exc)[:160]}")
            return None
    return _fs_client


def _fs_hash(obj: object) -> str:
    raw = json.dumps(obj, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _settings_snapshot(conn: sqlite3.Connection) -> dict:
    row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
    return {k: row[k] for k in row.keys() if k != "id"} if row else {}


def _settings_digest(snap: dict) -> str:
    return _fs_hash({k: v for k, v in snap.items() if k not in _SETTINGS_HASH_IGNORE})


def _news_digest(events: list, synced_at: float) -> str:
    # Ghi lại khi tin đổi, hoặc khi sang một ngày đồng bộ mới (để lần restart sau không gọi API lại).
    day = datetime.fromtimestamp(float(synced_at), _GMT7).date().isoformat()
    return _fs_hash({"events": events, "day": day})


def _fs_persist_settings() -> None:
    client = _get_firestore()
    if client is None:
        return
    with _fs_write_lock:
        with db() as conn:
            snap = _settings_snapshot(conn)
        if not snap:
            return
        digest = _settings_digest(snap)
        if _fs_saved_hash.get("settings") == digest:
            return
        try:
            client.collection(FS_COLLECTION).document(FS_SETTINGS_DOC).set({**snap, "saved_at": utc_now()})
            _fs_saved_hash["settings"] = digest
        except Exception as exc:
            print(f"[FIRESTORE] Lưu cấu hình lỗi: {type(exc).__name__}: {str(exc)[:160]}")


def _fs_persist_news() -> None:
    client = _get_firestore()
    if client is None:
        return
    with _fs_write_lock:
        with _news_feed_lock:
            feed = dict(_news_feed)
        synced_at = float(feed.get("synced_at") or 0)
        if synced_at <= 0:
            return
        events = list(feed.get("events") or [])
        digest = _news_digest(events, synced_at)
        if _fs_saved_hash.get("news") == digest:
            return
        doc = {
            "events_json": json.dumps(events, ensure_ascii=False),
            "synced_at": synced_at,
            "window_from": feed.get("window_from"),
            "window_to": feed.get("window_to"),
            "truncated": bool(feed.get("truncated")),
            "more_on_paid_plans": int(feed.get("more_on_paid_plans") or 0),
            "status": str(feed.get("status") or ""),
            "saved_at": utc_now(),
        }
        try:
            client.collection(FS_COLLECTION).document(FS_NEWS_DOC).set(doc)
            _fs_saved_hash["news"] = digest
        except Exception as exc:
            print(f"[FIRESTORE] Lưu lịch tin lỗi: {type(exc).__name__}: {str(exc)[:160]}")


def _fs_persist_news_quota() -> None:
    """Lưu bộ đếm lượt gọi API tin lên Firestore (ghi mỗi lần có lượt gọi, vài lần/ngày)."""
    client = _get_firestore()
    if client is None:
        return
    with _fs_write_lock:
        try:
            with db() as conn:
                row = conn.execute(
                    "SELECT last_attempt_date, attempt_count, last_attempt_ts, last_success_date "
                    "FROM news_sync_state WHERE id=1"
                ).fetchone()
            if not row:
                return
            client.collection(FS_COLLECTION).document(FS_NEWS_QUOTA_DOC).set({
                "last_attempt_date": str(row["last_attempt_date"] or ""),
                "attempt_count": int(row["attempt_count"] or 0),
                "last_attempt_ts": float(row["last_attempt_ts"] or 0),
                "last_success_date": str(row["last_success_date"] or ""),
                "saved_at": utc_now(),
            })
        except Exception as exc:
            print(f"[FIRESTORE] Lưu bộ đếm tin lỗi: {type(exc).__name__}: {str(exc)[:160]}")


def _fs_persist_async(kind: str) -> None:
    """Ghi nền để request API không phải chờ Firestore."""
    if _fs_unavailable:
        return
    target = {
        "settings": _fs_persist_settings,
        "news": _fs_persist_news,
        "news_quota": _fs_persist_news_quota,
    }.get(kind, _fs_persist_news)
    threading.Thread(target=target, name=f"fs-{kind}", daemon=True).start()


def _fs_restore_settings(client) -> None:
    snap = client.collection(FS_COLLECTION).document(FS_SETTINGS_DOC).get(timeout=FS_READ_TIMEOUT)
    if not snap.exists:
        # Lần đầu: mặc định bật đồng bộ tin tức rồi lưu cấu hình hiện tại lên Firestore.
        with db() as conn:
            conn.execute("UPDATE settings SET news_auto_sync_enabled=1 WHERE id=1")
        _fs_persist_settings()
        print("[FIRESTORE] Chưa có cấu hình trên Firestore: đã tạo từ cấu hình hiện tại")
        return
    data = snap.to_dict() or {}
    with db() as conn:
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(settings)").fetchall()}
        updates = {k: v for k, v in data.items() if k in cols and k != "id" and v is not None}
        if updates:
            clause = ", ".join(f"{k}=?" for k in updates)
            conn.execute(f"UPDATE settings SET {clause} WHERE id=1", list(updates.values()))
        restored = _settings_snapshot(conn)
    _fs_saved_hash["settings"] = _settings_digest(restored)
    print(f"[FIRESTORE] Đã khôi phục {len(updates)} mục cấu hình")


def _fs_restore_news(client) -> None:
    snap = client.collection(FS_COLLECTION).document(FS_NEWS_DOC).get(timeout=FS_READ_TIMEOUT)
    if not snap.exists:
        return
    data = snap.to_dict() or {}
    synced_at = float(data.get("synced_at") or 0)
    events = json.loads(data.get("events_json") or "[]")
    if synced_at <= 0 or not isinstance(events, list):
        return
    with db() as conn:
        row = conn.execute("SELECT synced_at FROM news_feed WHERE id=1").fetchone()
        if row is None or float(row["synced_at"]) < synced_at:
            conn.execute(
                "INSERT OR REPLACE INTO news_feed(id, events_json, synced_at) VALUES(1, ?, ?)",
                (json.dumps(events, ensure_ascii=False), synced_at),
            )
            # Có tin của ngày đó rồi thì lịch 00:05 hôm sau mới gọi API, restart không tốn thêm lượt.
            day = datetime.fromtimestamp(synced_at, _GMT7).date().isoformat()
            conn.execute(
                "INSERT INTO news_sync_state(id,last_attempt_date,attempt_count,last_attempt_ts,last_success_date) "
                "VALUES(1,?,0,0,?) ON CONFLICT(id) DO UPDATE SET last_success_date=excluded.last_success_date "
                "WHERE news_sync_state.last_success_date < excluded.last_success_date",
                (day, day),
            )
            with _news_feed_lock:
                _news_feed.update(
                    window_from=data.get("window_from"),
                    window_to=data.get("window_to"),
                    truncated=bool(data.get("truncated")),
                    more_on_paid_plans=int(data.get("more_on_paid_plans") or 0),
                )
            _fs_saved_hash["news"] = _news_digest(events, synced_at)
            print(f"[FIRESTORE] Đã khôi phục {len(events)} tin")


def _fs_restore_news_quota(client) -> None:
    snap = client.collection(FS_COLLECTION).document(FS_NEWS_QUOTA_DOC).get(timeout=FS_READ_TIMEOUT)
    if not snap.exists:
        return
    data = snap.to_dict() or {}
    day = str(data.get("last_attempt_date") or "")
    if not day:
        return
    count = int(data.get("attempt_count") or 0)
    ts = float(data.get("last_attempt_ts") or 0)
    success = str(data.get("last_success_date") or "")
    with db() as conn:
        row = conn.execute(
            "SELECT last_attempt_date, attempt_count FROM news_sync_state WHERE id=1"
        ).fetchone()
        local_day = str(row["last_attempt_date"] or "") if row else ""
        local_count = int(row["attempt_count"] or 0) if row else 0
        # Lấy bản mới hơn: ngày muộn hơn, hoặc cùng ngày nhưng đã đếm nhiều lượt hơn.
        if row is None or day > local_day or (day == local_day and count > local_count):
            conn.execute(
                "INSERT INTO news_sync_state(id,last_attempt_date,attempt_count,last_attempt_ts,last_success_date) "
                "VALUES(1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                "last_attempt_date=excluded.last_attempt_date, attempt_count=excluded.attempt_count, "
                "last_attempt_ts=excluded.last_attempt_ts, "
                "last_success_date=CASE WHEN excluded.last_success_date > news_sync_state.last_success_date "
                "THEN excluded.last_success_date ELSE news_sync_state.last_success_date END",
                (day, count, ts, success),
            )
            print(f"[FIRESTORE] Đã khôi phục bộ đếm tin: {count} lượt ngày {day}")
        elif success:
            conn.execute(
                "UPDATE news_sync_state SET last_success_date=? WHERE id=1 AND last_success_date<?",
                (success, success),
            )


def _fs_restore_state() -> None:
    client = _get_firestore()
    if client is None:
        return
    for name, fn in (("cấu hình", _fs_restore_settings), ("lịch tin", _fs_restore_news), ("bộ đếm tin", _fs_restore_news_quota)):
        try:
            fn(client)
        except Exception as exc:
            print(f"[FIRESTORE] Khôi phục {name} lỗi: {type(exc).__name__}: {str(exc)[:160]}")


# Digits của từng mã (MT5 gửi kèm nến)
_symbol_digits: dict[str, int] = {}


def send_telegram_rt_signal(item: "TodaySignalItem") -> bool:
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_CHAT_ID:
        return False
    local_time = datetime.fromtimestamp(
        item.signal_time, timezone.utc
    ).astimezone(_GMT7)
    direction = "▲ BUY" if item.direction == "BUY" else "▼ SELL"
    div_name = "Regular" if item.divergence.lower() in ("reg", "regular") else "Hidden"
    message = (
        "🔔 AI OOP V8 · REALTIME\n"
        f"{item.symbol} · {item.timeframe}\n"
        f"{direction} · {div_name} Divergence\n"
        f"Giá điểm phân kỳ: {item.price2:.{_symbol_digits.get(item.symbol, 5)}f}\n"
        f"RSI: {item.rsi1:.1f} → {item.rsi2:.1f}\n"
        f"Thời gian: {local_time:%d/%m/%Y %H:%M} (GMT+7)"
    )
    url = f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage"
    body = json.dumps({"chat_id": TELEGRAM_CHAT_ID, "text": message}).encode("utf-8")
    request = Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urlopen(request, timeout=6) as response:
            result = json.loads(response.read().decode("utf-8"))
        if result.get("ok") is True:
            return True
        print("[TELEGRAM] Telegram API rejected an RT notification")
    except Exception as exc:
        print(f"[TELEGRAM] RT notification failed: {type(exc).__name__}")
    return False


# ============ Fast Tick Cache & Helpers ============

def _set_latest_tick(
    symbol: str,
    bid: float | None,
    ask: float | None,
    last: float = 0.0,
    time_msc: int = 0,
    source: str = "mt5",
) -> dict:
    now_mono = time.monotonic()
    now_iso = utc_now()
    with _ticks_lock:
        prev = _latest_ticks.get(symbol, {})
        resolved_bid = float(bid) if (bid is not None and bid > 0) else prev.get("bid")
        resolved_ask = float(ask) if (ask is not None and ask > 0) else prev.get("ask")
        resolved_last = (
            float(last)
            if (last and last > 0)
            else (resolved_bid or resolved_ask or prev.get("last") or 0.0)
        )
        entry = {
            "symbol": symbol,
            "bid": resolved_bid,
            "ask": resolved_ask,
            "last": resolved_last,
            "time_msc": int(time_msc or prev.get("time_msc") or 0),
            "source": source,
            "updated_at": now_iso,
            "_mono": now_mono,
        }
        _latest_ticks[symbol] = entry
    public_entry = {k: v for k, v in entry.items() if not k.startswith("_")}
    _publish_tick(symbol, public_entry)
    return public_entry


def _offer_tick_to_queue(queue: asyncio.Queue, tick: dict) -> None:
    if queue.full():
        try:
            queue.get_nowait()
        except asyncio.QueueEmpty:
            pass
    try:
        queue.put_nowait(tick)
    except asyncio.QueueFull:
        pass


def _publish_tick(symbol: str, tick: dict) -> None:
    with _tick_subscribers_lock:
        subscribers = tuple(_tick_subscribers.get(symbol, ()))
    for loop, queue in subscribers:
        try:
            loop.call_soon_threadsafe(_offer_tick_to_queue, queue, tick)
        except RuntimeError:
            # Event loop đã đóng; subscriber sẽ được dọn khi stream kết thúc.
            pass


def _get_cached_tick(symbol: str, max_age_sec: float = 30.0) -> dict | None:
    now_mono = time.monotonic()
    with _ticks_lock:
        entry = _latest_ticks.get(symbol)
        if not entry:
            return None
        if (now_mono - float(entry.get("_mono", 0.0))) > max_age_sec:
            return None
        return {k: v for k, v in entry.items() if not k.startswith("_")}


def _get_all_cached_ticks() -> dict[str, dict]:
    with _ticks_lock:
        return {
            k: {kk: vv for kk, vv in v.items() if not kk.startswith("_")}
            for k, v in _latest_ticks.items()
        }


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with db() as conn:
        _ensure_settings_news_columns(conn)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_signals_queue ON signals(status, source, created_at)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_signals_source ON signals(source)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_today_signals_time ON today_signals(signal_time)")
        for r in conn.execute("SELECT symbol, MAX(digits) AS digits FROM candles GROUP BY symbol"):
            if r["digits"] is not None:
                _symbol_digits[r["symbol"]] = int(r["digits"])
    _fs_restore_state()          # khôi phục cấu hình + lịch tin từ Firestore trước khi phục vụ
    _load_news_feed_from_db()
    _fs_persist_async("news")     # nếu cache cục bộ mới hơn Firestore thì cập nhật (trùng thì bỏ qua)
    _news_stop.clear()
    threading.Thread(target=_news_sync_loop, name="news-sync", daemon=True).start()
    try:
        yield
    finally:
        _news_stop.set()
        global _conn
        with _db_lock:
            if _conn is not None:
                _conn.close()
                _conn = None


app = FastAPI(
    title="Forex AI Server",
    version="0.6.2-fast",
    description="Signal analysis and MT5 real-order bridge with runtime control panel.",
    lifespan=lifespan,
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)

_frontend_origins = [x.strip() for x in os.getenv(
    "FRONTEND_ORIGINS", "https://pinyincode.github.io,http://localhost:8000,http://127.0.0.1:8000"
).split(",") if x.strip()]
# Đăng ký trước CORS để phản hồi 429 vẫn có header CORS.
app.add_middleware(ProtectionMiddleware, api_key=API_KEY)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_frontend_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "OPTIONS"],
    allow_headers=["Content-Type", "X-API-Key"],
)
# Nén JSON/API responses lớn để giảm băng thông HTTP.
app.add_middleware(GZipMiddleware, minimum_size=500, compresslevel=5)


# Bộ đếm traffic chỉ lưu RAM: không ghi DB/log, không lưu query string hay API key.
# Được đăng ký sau GZipMiddleware để đếm số byte thực tế đã nén gửi ra mạng.
_traffic_lock = threading.Lock()
_traffic_started_at = time.time()
_traffic_totals = {"requests": 0, "request_bytes": 0, "request_bytes_unknown": 0, "response_bytes": 0, "errors": 0}
_traffic_routes: dict[str, dict] = {}


class LightweightTrafficMetricsMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        method = scope.get("method", "GET")
        track = path.startswith("/api/") and path != "/api/usage/stats"
        if not track:
            await self.app(scope, receive, send)
            return

        started = time.perf_counter()
        status_code = 500
        response_bytes = 0
        # Chỉ đọc Content-Length từ ASGI scope; không đọc/đệm request body.
        request_headers = dict(scope.get("headers", []))
        raw_content_length = request_headers.get(b"content-length")
        try:
            request_bytes = max(0, int(raw_content_length)) if raw_content_length is not None else None
        except (TypeError, ValueError):
            request_bytes = None

        async def measured_send(message):
            nonlocal status_code, response_bytes
            if message["type"] == "http.response.start":
                status_code = int(message.get("status", 500))
            elif message["type"] == "http.response.body":
                response_bytes += len(message.get("body", b""))
            await send(message)

        try:
            await self.app(scope, receive, measured_send)
        finally:
            elapsed_ms = (time.perf_counter() - started) * 1000
            route_key = f"{method} {path}"
            with _traffic_lock:
                _traffic_totals["requests"] += 1
                _traffic_totals["response_bytes"] += response_bytes
                if request_bytes is None:
                    _traffic_totals["request_bytes_unknown"] += 1
                else:
                    _traffic_totals["request_bytes"] += request_bytes
                if status_code >= 400:
                    _traffic_totals["errors"] += 1
                item = _traffic_routes.get(route_key)
                if item is None:
                    # Tránh tăng RAM vô hạn nếu có endpoint động bất thường.
                    if len(_traffic_routes) >= 100:
                        route_key = f"{method} /api/_other"
                        item = _traffic_routes.get(route_key)
                    if item is None:
                        item = {"requests": 0, "request_bytes": 0, "request_bytes_unknown": 0, "response_bytes": 0, "errors": 0, "total_ms": 0.0, "last_status": 0}
                        _traffic_routes[route_key] = item
                item["requests"] += 1
                if request_bytes is None:
                    item["request_bytes_unknown"] += 1
                else:
                    item["request_bytes"] += request_bytes
                item["response_bytes"] += response_bytes
                item["total_ms"] += elapsed_ms
                item["last_status"] = status_code
                if status_code >= 400:
                    item["errors"] += 1


app.add_middleware(LightweightTrafficMetricsMiddleware)
app.mount("/static", StaticFiles(directory=str(BASE_DIR / "dashboard")), name="static")


def require_key(x_api_key: str | None = Header(default=None)) -> None:
    if not API_KEY:
        raise HTTPException(status_code=503, detail="Server chưa cấu hình FOREX_API_KEY")
    if not x_api_key or not secrets.compare_digest(x_api_key, API_KEY):
        raise HTTPException(status_code=401, detail="API key không hợp lệ")


# ============ Models ============

class TickIn(BaseModel):
    symbol: str = Field(min_length=3, max_length=32)
    bid: float = Field(gt=0)
    ask: float = Field(gt=0)
    last: float = Field(default=0, ge=0)
    time_msc: int = Field(default=0, ge=0)
    timestamp: int = Field(default=0, ge=0)
    consumer_id: str = Field(default="mt5", max_length=40)

    @field_validator("symbol")
    @classmethod
    def normalize_tick_symbol(cls, value: str) -> str:
        return value.strip().upper()


class TickBatchIn(BaseModel):
    ticks: list[TickIn] = Field(min_length=1, max_length=200)


class SignalIn(BaseModel):
    symbol: str = Field(min_length=3, max_length=32)
    timeframe: Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
    direction: Literal["BUY", "SELL"]
    order_type: Literal["MARKET", "BUY_LIMIT", "SELL_LIMIT"] = Field(default="MARKET")
    entry: float = Field(gt=0)
    sl: float = Field(gt=0)
    tp: float = Field(default=0, ge=0)
    score: float = Field(default=0, ge=0, le=100)
    source: str = Field(default="api", max_length=40)
    risk_money: float = Field(default=25, gt=0, le=1000000)
    requested_lot: float = Field(default=0, ge=0, le=1000000)
    client_order_id: str | None = Field(default=None, min_length=8, max_length=64)

    @field_validator("symbol")
    @classmethod
    def normalize_symbol(cls, value: str) -> str:
        return value.strip().upper()

    @model_validator(mode="after")
    def validate_limit_order(self) -> "SignalIn":
        if self.order_type == "BUY_LIMIT":
            if self.direction != "BUY":
                raise ValueError("BUY_LIMIT chỉ áp dụng cho hướng BUY")
            if self.sl >= self.entry:
                raise ValueError("BUY_LIMIT yêu cầu SL < Entry")
            if self.tp > 0 and self.tp <= self.entry:
                raise ValueError("BUY_LIMIT yêu cầu TP > Entry")
        elif self.order_type == "SELL_LIMIT":
            if self.direction != "SELL":
                raise ValueError("SELL_LIMIT chỉ áp dụng cho hướng SELL")
            if self.sl <= self.entry:
                raise ValueError("SELL_LIMIT yêu cầu SL > Entry")
            if self.tp > 0 and self.tp >= self.entry:
                raise ValueError("SELL_LIMIT yêu cầu TP < Entry")
        else:
            if (self.direction == "BUY" and self.sl >= self.entry) or (
                self.direction == "SELL" and self.sl <= self.entry
            ):
                raise ValueError("SL phải nằm đúng phía so với entry")
            if self.tp > 0:
                if self.direction == "BUY" and self.tp <= self.entry:
                    raise ValueError("BUY yêu cầu TP > Entry")
                if self.direction == "SELL" and self.tp >= self.entry:
                    raise ValueError("SELL yêu cầu TP < Entry")
        return self


class Mt5AccountInfoIn(BaseModel):
    account_id: str = Field(min_length=1, max_length=32)
    login: int = Field(ge=0)
    name: str = Field(default="", max_length=120)
    server: str = Field(default="", max_length=120)
    broker: str = Field(default="", max_length=120)
    currency: str = Field(default="USD", max_length=16)
    leverage: int = Field(default=0, ge=0)
    account_mode: str = Field(default="DEMO", max_length=24)
    trade_allowed: bool = True
    expert_allowed: bool = True
    balance: float = 0.0
    equity: float = 0.0
    margin: float = 0.0
    free_margin: float = 0.0
    margin_level: float = 0.0
    profit: float = 0.0
    positions_count: int = Field(default=0, ge=0)
    orders_count: int = Field(default=0, ge=0)
    timestamp: int = Field(default=0, ge=0)

    @field_validator("currency", "account_mode")
    @classmethod
    def normalize_upper_str(cls, value: str) -> str:
        return value.strip().upper()


class Mt5AccountItemIn(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    ticket: str | int | None = None
    symbol: str = Field(min_length=3, max_length=32)
    timeframe: str = Field(default="MT5", min_length=1, max_length=16)
    direction: Literal["BUY", "SELL"]
    entry: float = Field(gt=0)
    sl: float = Field(default=0, ge=0)
    tp: float = Field(default=0, ge=0)
    volume: float = Field(gt=0)
    profit: float = 0
    opened_at: float = Field(default=0, ge=0)
    is_pending: bool = False
    order_type: str = Field(default="", max_length=32)
    magic: int = 0
    comment: str = Field(default="", max_length=120)
    source: Literal["TRADE_V9", "MT5_EXTERNAL"] = "MT5_EXTERNAL"


class Mt5AccountSnapshotIn(BaseModel):
    items: list[Mt5AccountItemIn] = Field(default_factory=list, max_length=500)


class RealTradeItemIn(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    ticket: str | int | None = None
    symbol: str = Field(min_length=3, max_length=32)
    timeframe: str = Field(default="—", max_length=16)
    direction: str = Field(min_length=2, max_length=16)
    entry: float = Field(ge=0)
    sl: float = Field(default=0, ge=0)
    tp: float = Field(default=0, ge=0)
    volume: float = Field(gt=0)
    profit: float
    outcome: str = Field(default="CLOSED", max_length=40)
    opened_at: float = Field(default=0, ge=0)
    closed_at: float = Field(gt=0)
    close_price: float = Field(default=0, ge=0)

    @field_validator("symbol")
    @classmethod
    def normalize_real_symbol(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("direction")
    @classmethod
    def normalize_real_dir(cls, value: str) -> str:
        up = value.strip().upper()
        if "BUY" in up:
            return "BUY"
        if "SELL" in up:
            return "SELL"
        return up or "BUY"


class RealHistoryBatchIn(BaseModel):
    replace: bool = Field(default=False)
    trades: list[RealTradeItemIn] = Field(default_factory=list, max_length=500)


class ClosePositionIn(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    ticket: str | int | None = None
    position_id: str | None = Field(default=None, max_length=64)
    symbol: str | None = Field(default=None, max_length=32)
    direction: Literal["BUY", "SELL"] | None = None
    order_type: str | None = Field(default=None, max_length=32)
    volume: float | None = Field(default=None, ge=0)
    entry: float | None = Field(default=None, ge=0)
    source: str | None = Field(default=None, max_length=40)
    is_pending: bool | None = None

    @field_validator("symbol")
    @classmethod
    def normalize_close_symbol(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class CloseRequestAckIn(BaseModel):
    request_id: str = Field(min_length=1, max_length=64)
    position_id: str = Field(default="", max_length=64)
    ok: bool
    message: str = Field(default="", max_length=500)
    kind: Literal["close", "cancel"] = "close"


class ModifySltpIn(BaseModel):
    ticket: str | int
    symbol: str | None = Field(default=None, max_length=32)
    old_sl: float = Field(default=0, ge=0)
    old_tp: float = Field(default=0, ge=0)
    new_sl: float = Field(default=0, ge=0)
    new_tp: float = Field(default=0, ge=0)

    @field_validator("symbol")
    @classmethod
    def normalize_sltp_symbol(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class SltpRequestAckIn(BaseModel):
    request_id: str = Field(min_length=1, max_length=64)
    ticket: str = Field(default="", max_length=64)
    ok: bool
    message: str = Field(default="", max_length=500)


class ModifyPendingIn(BaseModel):
    ticket: str | int
    symbol: str | None = Field(default=None, max_length=32)
    order_type: str | None = Field(default=None, max_length=32)
    old_entry: float = Field(default=0, ge=0)
    old_sl: float = Field(default=0, ge=0)
    old_tp: float = Field(default=0, ge=0)
    new_entry: float = Field(default=0, ge=0)
    new_sl: float = Field(default=0, ge=0)
    new_tp: float = Field(default=0, ge=0)

    @field_validator("symbol")
    @classmethod
    def normalize_pending_symbol(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().upper()
        return cleaned or None


class PendingModifyAckIn(BaseModel):
    request_id: str = Field(min_length=1, max_length=64)
    ticket: str = Field(default="", max_length=64)
    ok: bool
    message: str = Field(default="", max_length=500)


class AckIn(BaseModel):
    signal_id: str
    status: Literal["PLACED", "REJECTED", "ERROR"]
    message: str = Field(default="", max_length=500)


class HeartbeatIn(BaseModel):
    component: str = Field(min_length=2, max_length=40)
    status: Literal["online", "warning", "offline"]
    details: str = Field(default="", max_length=500)


class ScanUpdateIn(BaseModel):
    component: str = Field(min_length=2, max_length=40)
    symbols: list[str] = Field(default_factory=list, max_length=500)

    @field_validator("symbols")
    @classmethod
    def clean_symbols(cls, values: list[str]) -> list[str]:
        cleaned = []
        for value in values:
            item = value.strip().upper()[:48]
            if item and item not in cleaned:
                cleaned.append(item)
        return cleaned


class TodaySignalItem(BaseModel):
    symbol: str = Field(min_length=3, max_length=32)
    timeframe: Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
    direction: Literal["BUY", "SELL"]
    divergence: Literal["Reg", "Hid", "REG", "HID", "Regular", "Hidden"]
    signal_type: Literal["RT", "HIST"]
    signal_time: int = Field(gt=0)
    price1: float = Field(ge=0)
    price2: float = Field(ge=0)
    rsi1: float = Field(ge=0, le=100)
    rsi2: float = Field(ge=0, le=100)
    time1: int = Field(default=0, ge=0)
    time2: int = Field(default=0, ge=0)
    score: float = Field(default=0, ge=0, le=100)
    strength: Literal["", "WEAK", "STRONG"] = ""
    strong_threshold: float = Field(default=0, ge=0, le=100)
    rsi_diff: float = Field(default=0, ge=-100, le=100)
    volume_ratio: float = Field(default=0, ge=0, le=1000)
    rejection_score: float = Field(default=0, ge=0, le=1)
    trend_bonus: int = Field(default=0, ge=-100, le=100)
    distance_bars: int = Field(default=0, ge=0, le=10000)
    current_rsi: float = Field(default=0, ge=0, le=100)

    @field_validator("symbol")
    @classmethod
    def normalize_today_symbol(cls, value: str) -> str:
        return value.strip().upper()


class CandleItem(BaseModel):
    time: int = Field(gt=0)
    open: float = Field(gt=0)
    high: float = Field(gt=0)
    low: float = Field(gt=0)
    close: float = Field(gt=0)
    volume: float = Field(default=0, ge=0)


class CandleBatchIn(BaseModel):
    symbol: str = Field(min_length=3, max_length=32)
    timeframe: Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
    digits: int = Field(default=5, ge=0, le=10)
    tick_size: float = Field(default=0.00001, gt=0)
    tick_value: float = Field(default=0, ge=0)
    volume_min: float = Field(default=0, ge=0)
    volume_max: float = Field(default=0, ge=0)
    volume_step: float = Field(default=0, ge=0)
    ask: float | None = Field(default=None, ge=0)
    ask_price: float | None = Field(default=None, ge=0)
    candles: list[CandleItem] = Field(min_length=1, max_length=1000)
    # Tick đi kèm request nến (EA gộp để giảm số request/header HTTP)
    ticks: list[TickIn] = Field(default_factory=list, max_length=200)

    @field_validator("symbol")
    @classmethod
    def normalize_candle_symbol(cls, value: str) -> str:
        return value.strip().upper()

    @property
    def resolved_ask(self) -> float | None:
        if self.ask is not None and self.ask > 0:
            return float(self.ask)
        if self.ask_price is not None and self.ask_price > 0:
            return float(self.ask_price)
        return None


class TodaySignalsIn(BaseModel):
    signals: list[TodaySignalItem] = Field(default_factory=list, max_length=200)
    # Độ lệch giờ server broker so với UTC (giây), do ServerConnector gửi
    broker_offset_sec: int | None = Field(default=None, ge=-50400, le=50400)


class CommissionItemIn(BaseModel):
    symbol: str = Field(min_length=3, max_length=32)
    commission_per_lot: float = Field(ge=0, le=1000000)
    swap_long: float = Field(default=0, ge=-1000000, le=1000000)
    swap_short: float = Field(default=0, ge=-1000000, le=1000000)
    contract_size: float = Field(default=0, ge=0, le=1000000000)
    tick_value: float = Field(default=0, ge=0, le=1000000)
    point_size: float = Field(default=0, gt=0, le=1000000)
    source_updated_at: int = Field(default=0, ge=0)

    @field_validator("symbol")
    @classmethod
    def normalize_commission_symbol(cls, value: str) -> str:
        return value.strip().upper()


class CommissionBatchIn(BaseModel):
    account_id: str = Field(min_length=1, max_length=32)
    items: list[CommissionItemIn] = Field(min_length=1, max_length=200)


class SettingsIn(BaseModel):
    auto_trade_enabled: bool | None = None
    trailing_enabled: bool | None = None
    breakeven_enabled: bool | None = None
    news_filter_enabled: bool | None = None
    news_block_before_min: int | None = Field(default=None, ge=0, le=120)
    news_block_after_min: int | None = Field(default=None, ge=0, le=120)
    news_events_json: str | None = Field(default=None, max_length=20000)
    news_auto_sync_enabled: bool | None = None
    news_impact_filter: Literal["High", "High+Medium"] | None = None
    time_filter_enabled: bool | None = None
    emergency_stop: bool | None = None
    emergency_close_all: bool | None = None
    telegram_notifications_enabled: bool | None = None

    risk_money: float | None = Field(default=None, gt=0, le=100000)
    max_positions: int | None = Field(default=None, ge=0, le=50)
    reward_risk_ratio: float | None = Field(default=None, ge=0.1, le=20)
    risk_tolerance_pct: float | None = Field(default=None, ge=0, le=5)

    commission_fallback: float | None = Field(default=None, ge=0, le=10000)
    spread_buffer_points: int | None = Field(default=None, ge=0, le=10000)

    trailing_trigger_rr: float | None = Field(default=None, ge=0, le=10)
    trailing_lock_rr: float | None = Field(default=None, ge=0, le=10)
    breakeven_trigger_rr: float | None = Field(default=None, ge=0, le=10)
    trailing_mode: Literal["static", "dynamic"] | None = None

    trading_start_hour: int | None = Field(default=None, ge=0, le=23)
    trading_end_hour: int | None = Field(default=None, ge=0, le=23)

    updated_by: str = Field(default="dashboard", max_length=40)

    @field_validator("news_events_json")
    @classmethod
    def validate_news_events_json(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip() or "[]"
        parsed = json.loads(cleaned)
        if not isinstance(parsed, list):
            raise ValueError("news_events_json phải là một JSON array [...]")
        return json.dumps(parsed, ensure_ascii=False)


# ============ Routes ============

@app.get("/", response_class=HTMLResponse)
def dashboard():
    return FileResponse(BASE_DIR / "dashboard" / "index.html")


@app.get("/index.html", response_class=HTMLResponse)
def index_page():
    return FileResponse(BASE_DIR / "dashboard" / "index.html")


@app.get("/settings.html", response_class=HTMLResponse)
def settings_page():
    return FileResponse(BASE_DIR / "dashboard" / "settings.html")


@app.get("/config.js")
def config_js():
    path = BASE_DIR / "dashboard" / "config.js"
    if path.is_file():
        return FileResponse(path, media_type="application/javascript")
    return Response("// Không có config.js: dùng cùng địa chỉ với trang\n", media_type="application/javascript")


@app.get("/chart", response_class=HTMLResponse)
def chart_page():
    return FileResponse(BASE_DIR / "dashboard" / "chart.html")


@app.get("/api/auth/check", dependencies=[Depends(require_key)])
def auth_check():
    return {"ok": True}


@app.get("/api/usage/stats", dependencies=[Depends(require_key)])
def usage_stats():
    """Thống kê traffic API trong RAM kể từ lần khởi động gần nhất."""
    with _traffic_lock:
        totals = dict(_traffic_totals)
        routes = [
            {
                "endpoint": name,
                "requests": item["requests"],
                "request_bytes": item["request_bytes"],
                "request_kb": round(item["request_bytes"] / 1024, 2),
                "avg_request_bytes": round(item["request_bytes"] / (item["requests"] - item["request_bytes_unknown"])) if (item["requests"] - item["request_bytes_unknown"]) > 0 else 0,
                "request_bytes_unknown": item["request_bytes_unknown"],
                "response_bytes": item["response_bytes"],
                "response_kb": round(item["response_bytes"] / 1024, 2),
                "avg_bytes": round(item["response_bytes"] / item["requests"]) if item["requests"] else 0,
                "avg_ms": round(item["total_ms"] / item["requests"], 1) if item["requests"] else 0,
                "errors": item["errors"],
                "last_status": item["last_status"],
            }
            for name, item in _traffic_routes.items()
        ]
    routes.sort(key=lambda item: item["request_bytes"] + item["response_bytes"], reverse=True)
    return {
        "ok": True,
        "scope": "since_process_start",
        "uptime_seconds": int(max(0, time.time() - _traffic_started_at)),
        "totals": {
            **totals,
            "request_mb": round(totals["request_bytes"] / (1024 * 1024), 3),
            "response_mb": round(totals["response_bytes"] / (1024 * 1024), 3),
            "known_request_count": totals["requests"] - totals["request_bytes_unknown"],
        },
        "top_endpoints": routes[:30],
        "note": "request_bytes lấy từ Content-Length, không đọc request body; request chunked/không có Content-Length được đếm riêng ở request_bytes_unknown. response_bytes là byte phản hồi sau GZip. Không gồm overhead header/TLS. Bộ đếm reset khi server restart.",
    }


_health_ok_at = 0.0


@app.get("/api/health")
def health():
    global _health_ok_at
    t0 = time.perf_counter()
    # Gọi dồn dập trong 5 giây không chạm lại khóa SQLite.
    if time.monotonic() - _health_ok_at < 5:
        return {"status": "ok", "service": "forex-ai", "database": "ok", "mode": "REAL_ONLY",
                "latency_ms": 0.0, "time": utc_now()}
    try:
        with db() as conn:
            conn.execute("SELECT 1").fetchone()
        _health_ok_at = time.monotonic()
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "status": "ok",
            "service": "forex-ai",
            "database": "ok",
            "mode": "REAL_ONLY",
            "latency_ms": elapsed_ms,
            "time": utc_now(),
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"database_error: {type(exc).__name__}")


def _settings_row_to_dict(row: sqlite3.Row) -> dict:
    d = dict(row)
    for k in (
        "auto_trade_enabled", "trailing_enabled", "breakeven_enabled",
        "news_filter_enabled", "time_filter_enabled", "news_auto_sync_enabled",
        "telegram_notifications_enabled", "emergency_stop", "emergency_close_all",
    ):
        if k in d:
            d[k] = bool(d[k])
    d["news_block_before_min"] = int(d.get("news_block_before_min") if d.get("news_block_before_min") is not None else 3)
    d["news_block_after_min"] = int(d.get("news_block_after_min") if d.get("news_block_after_min") is not None else 3)
    if not d.get("news_events_json"):
        d["news_events_json"] = "[]"
    d["news_impact_filter"] = d.get("news_impact_filter") or "High"
    return d


def _format_account_rows(rows: list[sqlite3.Row]) -> list[dict]:
    now_utc = datetime.now(timezone.utc)
    result: list[dict] = []
    for r in rows:
        item = dict(r)
        item["trade_allowed"] = bool(item.get("trade_allowed"))
        item["expert_allowed"] = bool(item.get("expert_allowed"))
        try:
            age = (now_utc - datetime.fromisoformat(item["updated_at"])).total_seconds()
        except Exception:
            age = 0.0
        item["age_seconds"] = int(max(0, age))
        item["stale"] = age > 30
        result.append(item)
    return result


@app.get("/api/settings", dependencies=[Depends(require_key)])
def get_settings(include_auto_news: bool = Query(default=False)):
    with db() as conn:
        row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        if row is None:
            raise HTTPException(status_code=500, detail="Settings chưa khởi tạo")

    settings_dict = _settings_row_to_dict(row)

    # MT5 V9 nhận cả tin thủ công và lịch Finance Calendar qua cùng
    # news_events_json; không cần tạo thêm một luồng polling riêng.
    raw_manual = settings_dict.get("news_events_json") or "[]"
    try:
        manual_events = json.loads(raw_manual) if isinstance(raw_manual, str) else raw_manual
        if not isinstance(manual_events, list):
            manual_events = []
    except Exception:
        manual_events = []

    merged_events = list(manual_events)
    if include_auto_news and settings_dict.get("news_auto_sync_enabled"):
        merged_events.extend(_auto_news_events(settings_dict, symbol=None))

    # Loại bản ghi trùng nếu một sự kiện có mặt ở cả lịch thủ công và tự động.
    unique_events = []
    seen_events = set()
    for event in merged_events:
        if not isinstance(event, dict):
            continue
        event_time = event.get("time") or event.get("timestamp") or event.get("date") or ""
        currency = str(event.get("currency") or "").strip().upper()
        title = str(event.get("title") or event.get("name") or event.get("event") or "").strip()
        key = (str(event_time), currency, title.casefold())
        if key in seen_events:
            continue
        seen_events.add(key)
        unique_events.append(event)

    settings_dict["news_events_json"] = json.dumps(unique_events, ensure_ascii=False)
    return {"ok": True, "settings": settings_dict}


@app.put("/api/settings", dependencies=[Depends(require_key)])
def update_settings(payload: SettingsIn):
    updates: dict[str, object] = {}
    for field, value in payload.model_dump(exclude_none=True).items():
        if field == "updated_by":
            continue
        if isinstance(value, bool):
            updates[field] = 1 if value else 0
        else:
            updates[field] = value

    if not updates:
        raise HTTPException(status_code=422, detail="Không có field nào để cập nhật")

    now = utc_now()
    updates["updated_at"] = now
    updates["updated_by"] = payload.updated_by

    set_clause = ", ".join(f"{k}=?" for k in updates.keys())
    values = list(updates.values())

    with db() as conn:
        conn.execute(f"UPDATE settings SET {set_clause} WHERE id=1", values)
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("settings_updated",
             f"by={payload.updated_by} fields={list(updates.keys())}",
             now),
        )
        row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()

    _fs_persist_async("settings")
    return {"ok": True, "settings": _settings_row_to_dict(row), "updated_at": now}


@app.get("/api/news/status")
def get_news_status():
    with db() as conn:
        row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        s = _settings_row_to_dict(row) if row else {}
    status = evaluate_news_filter(s)
    return {"ok": True, **status, "feed": _news_feed_info(), "server_time": utc_now()}


@app.get("/api/news/key-status", dependencies=[Depends(require_key)])
def get_news_key_status():
    """Kiểm tra credential và quyền gọi đúng endpoint calendar, không tiết lộ key."""
    if not FC_API_KEY:
        return {
            "ok": False,
            "configured": False,
            "provider": "Finance Calendar",
            "message": "Render chưa nạp biến môi trường FC_API_KEY.",
        }

    headers = {
        "X-API-Key": FC_API_KEY,
        "User-Agent": "ForexAI-NewsCalendar/1.0",
        "Accept": "application/json",
    }
    checked_at = utc_now()

    # Bước 1: kiểm tra key/account; endpoint này không tiêu hao quota lịch.
    status_request = Request(
        "https://www.financecalendar.com/wp-json/fc/v1/keys/me",
        headers=headers,
    )
    try:
        with urlopen(status_request, timeout=15) as response:
            account = json.loads(response.read(65536).decode("utf-8"))
            account_http = response.status
    except HTTPError as exc:
        raw = exc.read(65536).decode("utf-8", errors="replace")
        try:
            detail = json.loads(raw)
        except Exception:
            detail = {"message": raw[:2000]}
        return {
            "ok": False, "configured": True, "provider": "Finance Calendar",
            "key_status_http": exc.code, "key_valid": False if exc.code in (401, 403) else None,
            "provider_error": detail, "checked_at": checked_at,
        }
    except Exception as exc:
        return {
            "ok": False, "configured": True, "provider": "Finance Calendar",
            "key_valid": None, "error": f"{type(exc).__name__}: {str(exc)[:500]}",
            "checked_at": checked_at,
        }

    # Bước 2: thử đúng endpoint + query mà job đồng bộ đang sử dụng.
    from_date, to_date = _fc_window()
    from urllib.parse import urlencode
    # Phải dùng đúng bộ tham số Free Developer; không gửi currency/tz (paid scope).
    query = urlencode({
        "from": from_date, "to": to_date,
        "impact": "high", "limit": 20,
    })
    calendar_request = Request(
        f"{FC_CALENDAR_URL}?{query}",
        headers=headers,
    )
    try:
        with urlopen(calendar_request, timeout=20) as response:
            calendar_payload = json.loads(response.read(1_000_000).decode("utf-8"))
            calendar_check = {
                "http_status": response.status,
                "ok": True,
                "event_count": len(calendar_payload.get("events", [])) if isinstance(calendar_payload, dict) else None,
                "window_from": from_date,
                "window_to": to_date,
            }
    except HTTPError as exc:
        raw = exc.read(65536).decode("utf-8", errors="replace")
        try:
            provider_error = json.loads(raw)
        except Exception:
            provider_error = {"message": raw[:4000]}
        calendar_check = {
            "http_status": exc.code,
            "ok": False,
            "window_from": from_date,
            "window_to": to_date,
            "provider_error": provider_error,
        }
    except Exception as exc:
        calendar_check = {
            "ok": False,
            "error": f"{type(exc).__name__}: {str(exc)[:500]}",
            "window_from": from_date,
            "window_to": to_date,
        }

    return {
        "ok": account_http == 200 and calendar_check.get("ok") is True,
        "configured": True,
        "provider": "Finance Calendar",
        "key_http_status": account_http,
        "key_valid": True,
        "account": account,
        "calendar_check": calendar_check,
        "checked_at": utc_now(),
    }


@app.post("/api/news/sync", dependencies=[Depends(require_key)])
def post_news_sync(reset_quota: bool = Query(default=False)):
    """Nút 'Đồng bộ ngay': gọi Finance Calendar thật, chung hạn mức NEWS_MAX_ATTEMPTS_PER_DAY/ngày (GMT+7)."""
    return sync_news_feed(mode="manual", reset_quota=reset_quota)


@app.get("/api/news/cache", dependencies=[Depends(require_key)])
def get_news_cache():
    _news_catchup_if_needed()
    with _news_feed_lock:
        events = list(_news_feed["events"])
    display_events = []
    for event in events:
        item = {
            "date": event.get("date"),
            "time": datetime.fromtimestamp(event["ts"], _GMT7).isoformat(timespec="minutes") if event.get("ts") is not None else None,
            "currency": event["currency"],
            "impact": event["impact"],
            "title": event["title"],
            "source_url": event.get("source_url"),
            "time_precision": event.get("time_precision"),
            "all_day": event.get("all_day", False),
        }
        display_events.append(item)
    return {"ok": True, "feed": _news_feed_info(), "events": display_events}


@app.get("/api/settings/commission", dependencies=[Depends(require_key)])
def get_commission_for_symbol(
    symbol: str = Query(min_length=3, max_length=32),
):
    sym = symbol.strip().upper()
    with db() as conn:
        row = conn.execute(
            "SELECT account_id, commission_per_lot, swap_long, swap_short, "
            "contract_size, tick_value, point_size, received_at "
            "FROM symbol_commissions WHERE symbol=? "
            "ORDER BY received_at DESC LIMIT 1",
            (sym,),
        ).fetchone()

        fallback_row = conn.execute(
            "SELECT commission_fallback FROM settings WHERE id=1"
        ).fetchone()
        fallback = float(fallback_row["commission_fallback"]) if fallback_row else 0.0

    if row is None:
        return {
            "ok": True,
            "symbol": sym,
            "has_data": False,
            "commission_per_lot": fallback,
            "source": "fallback",
        }

    return {
        "ok": True,
        "symbol": sym,
        "has_data": True,
        "commission_per_lot": float(row["commission_per_lot"]),
        "swap_long": float(row["swap_long"]),
        "swap_short": float(row["swap_short"]),
        "contract_size": float(row["contract_size"]),
        "tick_value": float(row["tick_value"]),
        "point_size": float(row["point_size"]),
        "account_id": row["account_id"],
        "received_at": row["received_at"],
        "source": "server_cache",
    }


def _get_latest_market_price(
    conn: sqlite3.Connection,
    symbol: str,
    timeframe: str | None = None,
) -> float | None:
    cached = _get_cached_tick(symbol, max_age_sec=15.0)
    if cached and cached.get("bid"):
        return float(cached["bid"])
    if timeframe:
        row = conn.execute(
            "SELECT close FROM candles WHERE symbol=? AND timeframe=? ORDER BY candle_time DESC LIMIT 1",
            (symbol, timeframe),
        ).fetchone()
        if row is not None:
            return float(row["close"])
    row = conn.execute(
        "SELECT close FROM candles WHERE symbol=? ORDER BY candle_time DESC LIMIT 1",
        (symbol,),
    ).fetchone()
    return float(row["close"]) if row is not None else None


def _get_latest_symbol_ask(
    conn: sqlite3.Connection,
    symbol: str,
    timeframe: str | None = None,
) -> float | None:
    cached = _get_cached_tick(symbol, max_age_sec=15.0)
    if cached and cached.get("ask"):
        return float(cached["ask"])
    if timeframe:
        row = conn.execute(
            "SELECT ask FROM candles WHERE symbol=? AND timeframe=? AND ask IS NOT NULL AND ask > 0 "
            "ORDER BY candle_time DESC LIMIT 1",
            (symbol, timeframe),
        ).fetchone()
        if row is not None:
            return float(row["ask"])
    row = conn.execute(
        "SELECT ask FROM candles WHERE symbol=? AND ask IS NOT NULL AND ask > 0 "
        "ORDER BY candle_time DESC LIMIT 1",
        (symbol,),
    ).fetchone()
    return float(row["ask"]) if row is not None else None


def _validate_limit_against_market(conn: sqlite3.Connection, payload: SignalIn) -> None:
    if payload.order_type not in ("BUY_LIMIT", "SELL_LIMIT"):
        return
    if payload.order_type == "BUY_LIMIT":
        market_price = (_get_latest_symbol_ask(conn, payload.symbol, payload.timeframe)
                        or _get_latest_market_price(conn, payload.symbol, payload.timeframe))
    else:
        market_price = _get_latest_market_price(conn, payload.symbol, payload.timeframe)
    if market_price is None:
        return
    if payload.order_type == "BUY_LIMIT" and payload.entry >= market_price:
        raise HTTPException(status_code=422, detail="BUY_LIMIT yêu cầu Entry thấp hơn giá hiện tại")
    if payload.order_type == "SELL_LIMIT" and payload.entry <= market_price:
        raise HTTPException(status_code=422, detail="SELL_LIMIT yêu cầu Entry cao hơn giá hiện tại")


def _insert_signal(
    conn: sqlite3.Connection,
    payload: SignalIn,
    source: str,
    status: str = "logged",
    signal_id: str | None = None,
) -> dict:
    created = utc_now()
    signal_id = signal_id or secrets.token_hex(12)
    conn.execute(
        "INSERT INTO signals(id,symbol,timeframe,direction,order_type,entry,sl,tp,score,risk_money,requested_lot,source,status,created_at) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (signal_id, payload.symbol, payload.timeframe, payload.direction, payload.order_type,
         payload.entry, payload.sl, payload.tp, payload.score, payload.risk_money, payload.requested_lot,
         source, status, created),
    )
    conn.execute(
        "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
        ("signal_created", f"{payload.symbol} {payload.timeframe} {payload.order_type} {signal_id} ({source})", created),
    )
    return {
        "ok": True,
        "signal_id": signal_id,
        "order_type": payload.order_type,
        "status": status,
        "created_at": created,
    }


@app.post("/api/mt5/ticks", dependencies=[Depends(require_key)])
def ingest_tick(payload: TickIn):
    tick = _set_latest_tick(
        symbol=payload.symbol,
        bid=payload.bid,
        ask=payload.ask,
        last=payload.last,
        time_msc=payload.time_msc,
        source=payload.consumer_id,
    )
    return {"ok": True, "tick": tick}


@app.post("/api/mt5/ticks/batch", dependencies=[Depends(require_key)])
def ingest_tick_batch(payload: TickBatchIn):
    count = 0
    for item in payload.ticks:
        _set_latest_tick(
            symbol=item.symbol,
            bid=item.bid,
            ask=item.ask,
            last=item.last,
            time_msc=item.time_msc,
            source=item.consumer_id,
        )
        count += 1
    # Chỉ trả số lượng (EA không dùng nội dung tick) để giảm băng thông ra.
    return {"ok": True, "count": count}


@app.get("/api/mt5/ticks", dependencies=[Depends(require_key)])
def get_latest_ticks(symbol: str | None = Query(default=None, max_length=32)):
    if symbol:
        sym = symbol.strip().upper()
        t = _get_cached_tick(sym, max_age_sec=120.0)
        return {"ok": True, "symbol": sym, "tick": t}
    return {"ok": True, "ticks": _get_all_cached_ticks(), "server_time": utc_now()}

@app.get("/api/mt5/ticks/stream", dependencies=[Depends(require_key)])
async def stream_latest_tick(symbol: str = Query(min_length=3, max_length=32)):
    """Một kết nối SSE dài hạn; tick được fanout trực tiếp từ bộ nhớ dùng chung."""
    sym = symbol.strip().upper()
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue(maxsize=1)
    subscriber = (loop, queue)
    with _tick_subscribers_lock:
        _tick_subscribers.setdefault(sym, set()).add(subscriber)

    initial = _get_cached_tick(sym, max_age_sec=120.0)
    if initial:
        queue.put_nowait(initial)

    async def events():
        try:
            while True:
                try:
                    tick = await asyncio.wait_for(queue.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                payload = json.dumps({"ok": True, "symbol": sym, "tick": tick}, separators=(",", ":"))
                yield f"data: {payload}\n\n"
        finally:
            with _tick_subscribers_lock:
                listeners = _tick_subscribers.get(sym)
                if listeners is not None:
                    listeners.discard(subscriber)
                    if not listeners:
                        _tick_subscribers.pop(sym, None)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@app.post("/api/signals", dependencies=[Depends(require_key)])
def create_signal(payload: SignalIn):
    with db() as conn:
        _validate_limit_against_market(conn, payload)
        if payload.source.startswith("div-"):
            existing = conn.execute(
                "SELECT id,status,created_at FROM signals WHERE source=?",
                (payload.source,),
            ).fetchone()
            if existing:
                return {"ok": True, "duplicate": True, "signal_id": existing["id"],
                        "status": existing["status"], "created_at": existing["created_at"]}
        return _insert_signal(conn, payload, payload.source, status="logged")


@app.post("/api/signals/realtime", dependencies=[Depends(require_key)])
def create_realtime_signal(payload: SignalIn):
    now_dt = datetime.now(timezone.utc).astimezone(_GMT7)
    now_ts = now_dt.timestamp()
    with db() as conn:
        settings_row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        s = _settings_row_to_dict(settings_row) if settings_row else {}

        if s.get("emergency_stop"):
            return {"ok": True, "displayed": False, "reason": "emergency_stop"}

        if payload.source.startswith("div-"):
            existing = conn.execute(
                "SELECT id, status, created_at FROM signals WHERE source=?",
                (payload.source,),
            ).fetchone()
            if existing:
                return {
                    "ok": True,
                    "displayed": True,
                    "duplicate": True,
                    "signal_id": existing["id"],
                    "status": existing["status"],
                }

        news_status = evaluate_news_filter(s, now_ts=now_ts, symbol=payload.symbol)
        notes: list[str] = []
        if not s.get("auto_trade_enabled", True):
            notes.append("auto_trade_disabled")
        if news_status["blocked"]:
            notes.append(news_status.get("reason") or "news_blocked")
            conn.execute(
                "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
                ("signal_news_window",
                 f"{payload.symbol} {payload.timeframe} {payload.direction} ({payload.source}) - {news_status.get('detail')}",
                 utc_now()),
            )
        if s.get("time_filter_enabled", True):
            start_h = int(s.get("trading_start_hour", 7))
            end_h = int(s.get("trading_end_hour", 23))
            cur_h = now_dt.hour
            in_hours = (cur_h >= start_h and cur_h < end_h) if start_h <= end_h else (cur_h >= start_h or cur_h < end_h)
            if not in_hours:
                notes.append("outside_trading_hours")

        risk_money = float(s.get("risk_money", payload.risk_money))
        rr = float(s.get("reward_risk_ratio", 2.0))
        tp_val = payload.tp
        if tp_val <= 0 and rr > 0:
            sl_dist = abs(payload.entry - payload.sl)
            tp_val = (payload.entry + sl_dist * rr) if payload.direction == "BUY" else (payload.entry - sl_dist * rr)

        adjusted_payload = payload.model_copy(update={
            "risk_money": risk_money,
            "tp": tp_val,
        })
        created = _insert_signal(conn, adjusted_payload, payload.source, status="displayed")
        return {
            **created,
            "displayed": True,
            "execution_mode": "direct_gv",
            "filter_notes": notes,
        }


def _trade_block_reason(s: dict, now_dt: datetime, symbol: str | None = None, check_news: bool = True) -> str | None:
    """Lý do đang chặn lệnh (emergency / tin / giờ giao dịch), None nếu được phép."""
    if s.get("emergency_stop"):
        return "emergency_stop"
    if check_news:
        news_status = evaluate_news_filter(s, now_ts=now_dt.timestamp(), symbol=symbol)
        if news_status["blocked"]:
            return news_status.get("reason") or "news_blocked"
    if s.get("time_filter_enabled", True):
        start_h = int(s.get("trading_start_hour", 7))
        end_h = int(s.get("trading_end_hour", 23))
        cur_h = now_dt.hour
        in_hours = (start_h <= cur_h < end_h) if start_h <= end_h else (cur_h >= start_h or cur_h < end_h)
        if not in_hours:
            return "outside_trading_hours"
    return None


@app.post("/api/chart/order", dependencies=[Depends(require_key)])
def chart_order(payload: SignalIn):
    if payload.requested_lot <= 0:
        raise HTTPException(status_code=422, detail="Thiếu lot đã tính từ Risk và khoảng Entry-SL")
    signal_id = (hashlib.sha256(payload.client_order_id.encode()).hexdigest()[:24]
                 if payload.client_order_id else None)
    with db() as conn:
        if signal_id:
            existing = conn.execute(
                "SELECT status, created_at, order_type FROM signals WHERE id=?", (signal_id,)
            ).fetchone()
            if existing:
                return {"ok": True, "duplicate": True, "signal_id": signal_id,
                        "order_type": existing["order_type"], "status": existing["status"],
                        "created_at": existing["created_at"]}
        settings_row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        s = _settings_row_to_dict(settings_row) if settings_row else {}
        reason = _trade_block_reason(s, datetime.now(timezone.utc).astimezone(_GMT7), symbol=payload.symbol)
        if reason:
            raise HTTPException(status_code=409, detail=f"Đang chặn giao dịch: {reason}")
        _validate_limit_against_market(conn, payload)
        return _insert_signal(conn, payload, "web-chart", status="pending", signal_id=signal_id)


@app.get("/api/mt5/next", dependencies=[Depends(require_key)])
def next_signal(consumer: str = Query(default="mt5", min_length=2, max_length=40)):
    now_dt = datetime.now(timezone.utc).astimezone(_GMT7)
    stale_cutoff = (datetime.now(timezone.utc) - timedelta(seconds=STALE_SECONDS)).isoformat()

    with db() as conn:
        settings_row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        s = _settings_row_to_dict(settings_row) if settings_row else {}

        # Tin chỉ chặn lệnh của cặp liên quan; emergency / giờ giao dịch chặn tất cả
        for pending in conn.execute(
            "SELECT id, symbol FROM signals WHERE status='pending' AND source='web-chart'"
        ).fetchall():
            news = evaluate_news_filter(s, now_ts=now_dt.timestamp(), symbol=pending["symbol"])
            if news["blocked"]:
                conn.execute(
                    "UPDATE signals SET status='expired', ack_status='REJECTED', ack_message=? WHERE id=?",
                    (f"Bị chặn: {news.get('reason') or 'news_blocked'}", pending["id"]),
                )

        reason = _trade_block_reason(s, now_dt, check_news=False)
        if reason:
            # Hủy lệnh đang chờ để không bị gửi trễ khi hết chặn
            conn.execute(
                "UPDATE signals SET status='expired', ack_status='REJECTED', ack_message=? "
                "WHERE status='pending' AND source='web-chart'",
                (f"Bị chặn: {reason}",),
            )
            return {"ok": True, "signal": None, "reason": reason, "consumer": consumer}

        conn.execute(
            "UPDATE signals SET status='expired', ack_status='ERROR', "
            "ack_message='Không nhận được ACK - kiểm tra MT5' "
            "WHERE status='claimed' AND source='web-chart' AND claimed_at < ?",
            (stale_cutoff,),
        )

        conn.execute(
            "UPDATE signals SET status='expired', ack_status='ERROR', ack_message='Hết hạn chờ MT5' "
            "WHERE status='pending' AND source='web-chart' AND created_at < ?",
            (stale_cutoff,),
        )

        row = conn.execute(
            "SELECT * FROM signals WHERE status='pending' AND source='web-chart' "
            "ORDER BY created_at ASC LIMIT 1"
        ).fetchone()

        if row is None:
            return {"ok": True, "signal": None, "reason": "no_manual_order", "consumer": consumer}

        claimed_at = utc_now()
        conn.execute(
            "UPDATE signals SET status='claimed', claimed_by=?, claimed_at=? WHERE id=? AND status='pending'",
            (consumer, claimed_at, row["id"]),
        )
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("manual_signal_claimed", f"{row['symbol']} {row['order_type']} {row['id']} by {consumer}", claimed_at),
        )

        return {
            "ok": True,
            "consumer": consumer,
            "signal": {
                "id": row["id"],
                "symbol": row["symbol"],
                "timeframe": row["timeframe"],
                "direction": row["direction"],
                "order_type": row["order_type"],
                "entry": float(row["entry"]),
                "sl": float(row["sl"]),
                "tp": float(row["tp"]),
                "score": float(row["score"]),
                "risk_money": float(row["risk_money"]),
                "requested_lot": float(row["requested_lot"]),
                "source": row["source"],
                "created_at": row["created_at"],
            },
        }


@app.post("/api/mt5/ack", dependencies=[Depends(require_key)])
def acknowledge(payload: AckIn):
    now = utc_now()
    with db() as conn:
        cur = conn.execute(
            "UPDATE signals SET status='completed',ack_at=?,ack_status=?,ack_message=? "
            "WHERE id=? AND status IN ('claimed','pending','displayed','logged','expired')",
            (now, payload.status, payload.message, payload.signal_id),
        )
        if cur.rowcount != 1:
            raise HTTPException(status_code=404, detail="Không tìm thấy tín hiệu cần xác nhận")
        conn.execute("INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
                     ("mt5_ack", f"{payload.signal_id}: {payload.status} {payload.message}", now))
    return {"ok": True}


def _cleanup_recently_acked():
    now = time.time()
    expired = [k for k, t in _recently_acked.items() if now - t > _ACK_COOLDOWN]
    for k in expired:
        _recently_acked.pop(k, None)


@app.post("/api/mt5/account-info", dependencies=[Depends(require_key)])
def update_mt5_account_info(payload: Mt5AccountInfoIn):
    now = utc_now()
    acc_id = payload.account_id.strip()
    with db() as conn:
        conn.execute(
            """
            INSERT INTO mt5_account_info(
                account_id, login, name, server, broker, currency, leverage, account_mode,
                trade_allowed, expert_allowed, balance, equity, margin, free_margin,
                margin_level, profit, positions_count, orders_count, source_timestamp, updated_at
            ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(account_id) DO UPDATE SET
                login=excluded.login,
                name=excluded.name,
                server=excluded.server,
                broker=excluded.broker,
                currency=excluded.currency,
                leverage=excluded.leverage,
                account_mode=excluded.account_mode,
                trade_allowed=excluded.trade_allowed,
                expert_allowed=excluded.expert_allowed,
                balance=excluded.balance,
                equity=excluded.equity,
                margin=excluded.margin,
                free_margin=excluded.free_margin,
                margin_level=excluded.margin_level,
                profit=excluded.profit,
                positions_count=excluded.positions_count,
                orders_count=excluded.orders_count,
                source_timestamp=excluded.source_timestamp,
                updated_at=excluded.updated_at
            """,
            (
                acc_id,
                payload.login,
                payload.name,
                payload.server,
                payload.broker,
                payload.currency,
                payload.leverage,
                payload.account_mode,
                1 if payload.trade_allowed else 0,
                1 if payload.expert_allowed else 0,
                payload.balance,
                payload.equity,
                payload.margin,
                payload.free_margin,
                payload.margin_level,
                payload.profit,
                payload.positions_count,
                payload.orders_count,
                payload.timestamp,
                now,
            ),
        )
    # Chỉ xác nhận yêu cầu sau khi MT5 đã gửi snapshot tài khoản thành công.
    global _account_refresh_pending
    with _account_refresh_lock:
        _account_refresh_pending = False
    return {"ok": True, "account_id": acc_id, "updated_at": now}


@app.post("/api/mt5/account-refresh/request", dependencies=[Depends(require_key)])
def request_mt5_account_refresh():
    global _account_refresh_pending
    with _account_refresh_lock:
        _account_refresh_pending = True
    return {"ok": True, "queued_at": utc_now()}


@app.post("/api/mt5/resync/request", dependencies=[Depends(require_key)])
def request_mt5_resync():
    global _resync_seq
    with _account_refresh_lock:
        _resync_seq += 1
    return {"ok": True, "queued_at": utc_now()}


@app.get("/api/mt5/account-info", dependencies=[Depends(require_key)])
def get_mt5_account_info(account_id: str | None = Query(default=None, max_length=32)):
    with db() as conn:
        if account_id:
            rows = conn.execute(
                "SELECT * FROM mt5_account_info WHERE account_id=?",
                (account_id.strip(),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM mt5_account_info ORDER BY updated_at DESC"
            ).fetchall()
    return {"ok": True, "accounts": _format_account_rows(rows), "server_time": utc_now()}


@app.post("/api/mt5/account-snapshot", dependencies=[Depends(require_key)])
def update_mt5_account_snapshot(payload: Mt5AccountSnapshotIn):
    now = utc_now()
    _cleanup_recently_acked()
    with db() as conn:
        conn.execute("DELETE FROM mt5_account_items")
        if payload.items:
            filtered = [
                item for item in payload.items
                if str(item.id) not in _recently_acked
                and (str(item.ticket) if item.ticket is not None else "") not in _recently_acked
            ]
            if filtered:
                conn.executemany(
                    "INSERT INTO mt5_account_items(id,ticket,symbol,timeframe,direction,entry,sl,tp,volume,profit,"
                    "opened_at,is_pending,order_type,magic,comment,source,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    [
                        (
                            item.id,
                            str(item.ticket).strip() if item.ticket is not None else item.id,
                            item.symbol.upper(),
                            item.timeframe,
                            item.direction,
                            item.entry,
                            item.sl,
                            item.tp,
                            item.volume,
                            item.profit,
                            item.opened_at,
                            1 if item.is_pending else 0,
                            item.order_type,
                            item.magic,
                            item.comment,
                            item.source,
                            now,
                        )
                        for item in filtered
                    ],
                )
        conn.execute(
            "INSERT OR REPLACE INTO heartbeats(component,status,details,updated_at) VALUES(?,?,?,?)",
            ("mt5-account-snapshot", "online", f"{len(payload.items)} lệnh/vị thế", now),
        )
    return {"ok": True, "items": len(payload.items), "updated_at": now}


def _find_matching_item(
    conn: sqlite3.Connection,
    table: str,
    pos_id: str,
    want_pending: int | None,
    symbol: str | None,
    direction: str | None,
):
    if pos_id:
        if want_pending is None:
            row = conn.execute(
                f"SELECT * FROM {table} WHERE id=? OR ticket=?",
                (pos_id, pos_id),
            ).fetchone()
        else:
            row = conn.execute(
                f"SELECT * FROM {table} WHERE (id=? OR ticket=?) AND is_pending=?",
                (pos_id, pos_id, want_pending),
            ).fetchone()
        return row

    if symbol:
        clauses = ["symbol=?"]
        params: list = [symbol]
        if want_pending is not None:
            clauses.append("is_pending=?")
            params.append(want_pending)
        if direction:
            clauses.append("direction=?")
            params.append(direction)
        sql = f"SELECT * FROM {table} WHERE " + " AND ".join(clauses) + " ORDER BY opened_at ASC LIMIT 1"
        return conn.execute(sql, params).fetchone()
    return None


def _enqueue_close_position(payload: ClosePositionIn, kind: Literal["close", "cancel"]) -> dict:
    ticket_str = str(payload.ticket).strip() if payload.ticket is not None else ""
    pos_id = (payload.position_id or payload.id or ticket_str or "").strip()
    if not pos_id and not payload.symbol:
        raise HTTPException(status_code=422, detail="Thiếu thông tin vị thế/lệnh chờ cần đóng/hủy")

    if payload.is_pending is not None:
        want_pending: int | None = 1 if payload.is_pending else 0
    elif kind == "cancel":
        want_pending = 1
    else:
        want_pending = 0

    now = utc_now()
    with db() as conn:
        row = _find_matching_item(conn, "mt5_account_items", pos_id, want_pending, payload.symbol, payload.direction)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy vị thế/lệnh chờ trên MT5")

        resolved_id = row["id"]
        resolved_ticket = (row["ticket"] if row["ticket"] else "") or ticket_str or resolved_id
        resolved_sym = row["symbol"]
        resolved_dir = row["direction"]
        resolved_pending = 1 if row["is_pending"] else 0
        resolved_kind = "cancel" if resolved_pending else kind
        resolved_order_type = (payload.order_type or row["order_type"] or (
            ("BUY_LIMIT" if resolved_dir == "BUY" else "SELL_LIMIT") if resolved_pending else "MARKET"
        )).strip().upper()

        # Chỉ coi là trùng khi đúng cùng một vị thế/ticket
        existing = conn.execute(
            "SELECT request_id FROM close_requests WHERE status='pending' AND kind=? "
            "AND (position_id=? OR ticket=?)",
            (resolved_kind, resolved_id, resolved_ticket),
        ).fetchone()
        if existing:
            return {
                "ok": True,
                "request_id": existing["request_id"],
                "status": "pending",
                "kind": resolved_kind,
                "order_type": resolved_order_type,
                "message": "Đã có yêu cầu đang chờ xử lý",
            }

        request_id = secrets.token_hex(10)
        conn.execute(
            "INSERT INTO close_requests(request_id,position_id,ticket,symbol,direction,status,created_at,kind,is_pending,order_type) "
            "VALUES(?,?,?,?,?,'pending',?,?,?,?)",
            (request_id, resolved_id, resolved_ticket, resolved_sym, resolved_dir, now,
             resolved_kind, resolved_pending, resolved_order_type),
        )
        verb = "Hủy" if resolved_kind == "cancel" else "Đóng"
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            (
                f"{resolved_kind}_requested",
                f"{verb} {resolved_sym} {resolved_dir} {resolved_order_type} ({resolved_id or resolved_ticket or request_id})",
                now,
            ),
        )
    return {
        "ok": True,
        "request_id": request_id,
        "status": "pending",
        "kind": resolved_kind,
        "order_type": resolved_order_type,
        "message": f"Đã gửi yêu cầu {verb.lower()} {resolved_sym} {resolved_order_type}".strip(),
    }


@app.post("/api/chart/close", dependencies=[Depends(require_key)])
def chart_close_position(payload: ClosePositionIn):
    return _enqueue_close_position(payload, kind="close")


@app.post("/api/chart/cancel", dependencies=[Depends(require_key)])
def chart_cancel_pending(payload: ClosePositionIn):
    return _enqueue_close_position(payload, kind="cancel")


def _fetch_pending_close_requests() -> list[dict]:
    now = time.time()
    cutoff = datetime.fromtimestamp(now - CLOSE_REQUEST_TTL, timezone.utc).isoformat()
    with db() as conn:
        conn.execute(
            "UPDATE close_requests SET status='expired',acked_at=?,message='Hết hạn chờ MT5' "
            "WHERE status='pending' AND created_at < ?",
            (utc_now(), cutoff),
        )
        return [dict(r) for r in conn.execute(
            "SELECT request_id, position_id, ticket, symbol, direction, kind, is_pending, order_type "
            "FROM close_requests WHERE status='pending' ORDER BY created_at ASC LIMIT 20"
        ).fetchall()]


@app.get("/api/mt5/close-requests", dependencies=[Depends(require_key)])
def get_close_requests():
    return {"ok": True, "close_requests": _fetch_pending_close_requests()}


@app.post("/api/mt5/close-requests/ack", dependencies=[Depends(require_key)])
def ack_close_request(payload: CloseRequestAckIn):
    now = utc_now()
    with db() as conn:
        req_row = conn.execute(
            "SELECT * FROM close_requests WHERE request_id=?", (payload.request_id,)
        ).fetchone()
        if req_row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy close request")
        conn.execute(
            "UPDATE close_requests SET status='acked',acked_at=?,ok=?,message=? WHERE request_id=?",
            (now, 1 if payload.ok else 0, payload.message, payload.request_id),
        )
        pos_target = (payload.position_id or (req_row["position_id"] if req_row else "") or "").strip()
        ticket_target = ((req_row["ticket"] if req_row and req_row["ticket"] else "") or "").strip()
        if payload.ok:
            acked_time = time.time()
            if pos_target:
                _recently_acked[pos_target] = acked_time
            if ticket_target:
                _recently_acked[ticket_target] = acked_time
            if pos_target and ticket_target:
                conn.execute(
                    "DELETE FROM mt5_account_items WHERE id=? OR ticket=? OR id=? OR ticket=?",
                    (pos_target, pos_target, ticket_target, ticket_target),
                )
            elif pos_target:
                conn.execute("DELETE FROM mt5_account_items WHERE id=? OR ticket=?", (pos_target, pos_target))
            elif ticket_target:
                conn.execute("DELETE FROM mt5_account_items WHERE id=? OR ticket=?", (ticket_target, ticket_target))
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("close_ack",
             f"{payload.request_id} [{payload.kind}] ({pos_target or ticket_target}): ok={payload.ok} {payload.message}".strip(),
             now),
        )
    return {"ok": True}


@app.post("/api/mt5/modify-sltp", dependencies=[Depends(require_key)])
def modify_sltp(payload: ModifySltpIn):
    ticket_str = str(payload.ticket).strip()
    if not ticket_str:
        raise HTTPException(status_code=422, detail="Thiếu ticket")
    if payload.new_sl <= 0 and payload.new_tp <= 0:
        raise HTTPException(status_code=422, detail="Cần ít nhất SL hoặc TP mới")
    now = utc_now()
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM mt5_account_items WHERE (id=? OR ticket=?) AND is_pending=0",
            (ticket_str, ticket_str),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy vị thế đang mở với ticket này")
        sym = row["symbol"]
        entry = float(row["entry"])
        direction = row["direction"]
        # So với giá thị trường (không phải Entry) để cho phép hòa vốn / khóa lãi
        if direction == "BUY":
            ref = _get_latest_market_price(conn, sym) or entry
        else:
            ref = _get_latest_symbol_ask(conn, sym) or entry
        sl_changed = payload.new_sl > 0 and abs(payload.new_sl - float(row["sl"] or 0)) > 1e-10
        tp_changed = payload.new_tp > 0 and abs(payload.new_tp - float(row["tp"] or 0)) > 1e-10
        if sl_changed:
            if direction == "BUY" and payload.new_sl >= ref:
                raise HTTPException(status_code=422, detail="SL BUY phải thấp hơn giá hiện tại")
            if direction == "SELL" and payload.new_sl <= ref:
                raise HTTPException(status_code=422, detail="SL SELL phải cao hơn giá hiện tại")
        if tp_changed:
            if direction == "BUY" and payload.new_tp <= ref:
                raise HTTPException(status_code=422, detail="TP BUY phải cao hơn giá hiện tại")
            if direction == "SELL" and payload.new_tp >= ref:
                raise HTTPException(status_code=422, detail="TP SELL phải thấp hơn giá hiện tại")

        existing = conn.execute(
            "SELECT request_id FROM sltp_requests WHERE status='pending' AND ticket=?",
            (ticket_str,),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE sltp_requests SET new_sl=?, new_tp=?, created_at=? WHERE request_id=?",
                (payload.new_sl, payload.new_tp, now, existing["request_id"]),
            )
            request_id = existing["request_id"]
        else:
            request_id = secrets.token_hex(10)
            conn.execute(
                "INSERT INTO sltp_requests(request_id,ticket,symbol,old_sl,old_tp,new_sl,new_tp,status,created_at) "
                "VALUES(?,?,?,?,?,?,?,'pending',?)",
                (request_id, ticket_str, sym, payload.old_sl, payload.old_tp,
                 payload.new_sl, payload.new_tp, now),
            )
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("sltp_requested",
             f"ticket={ticket_str} {sym} SL {payload.old_sl}->{payload.new_sl} TP {payload.old_tp}->{payload.new_tp}",
             now),
        )
    return {"ok": True, "request_id": request_id, "status": "pending", "ticket": ticket_str}


@app.get("/api/mt5/sltp-requests", dependencies=[Depends(require_key)])
def get_sltp_requests():
    now = time.time()
    cutoff = datetime.fromtimestamp(now - SLTP_REQUEST_TTL, timezone.utc).isoformat()
    with db() as conn:
        conn.execute(
            "UPDATE sltp_requests SET status='expired',acked_at=?,message='Hết hạn chờ MT5' "
            "WHERE status='pending' AND created_at < ?",
            (utc_now(), cutoff),
        )
        rows = [dict(r) for r in conn.execute(
            "SELECT request_id, ticket, symbol, old_sl, old_tp, new_sl, new_tp "
            "FROM sltp_requests WHERE status='pending' ORDER BY created_at ASC LIMIT 20"
        ).fetchall()]
    return {"ok": True, "sltp_requests": rows}


@app.post("/api/mt5/sltp-requests/ack", dependencies=[Depends(require_key)])
def ack_sltp_request(payload: SltpRequestAckIn):
    now = utc_now()
    with db() as conn:
        req_row = conn.execute(
            "SELECT * FROM sltp_requests WHERE request_id=?", (payload.request_id,)
        ).fetchone()
        if req_row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy SLTP request")
        conn.execute(
            "UPDATE sltp_requests SET status='acked',acked_at=?,ok=?,message=? WHERE request_id=?",
            (now, 1 if payload.ok else 0, payload.message, payload.request_id),
        )
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("sltp_ack", f"{payload.request_id} ticket={payload.ticket}: ok={payload.ok} {payload.message}".strip(), now),
        )
    return {"ok": True}


def _expire_stale_pending_modifies(conn: sqlite3.Connection) -> None:
    cutoff = datetime.fromtimestamp(time.time() - PENDING_MODIFY_TTL, timezone.utc).isoformat()
    conn.execute(
        "UPDATE pending_modify_requests SET status='expired',acked_at=?,message='Hết hạn chờ MT5' "
        "WHERE status='pending' AND created_at < ?",
        (utc_now(), cutoff),
    )


@app.post("/api/mt5/modify-pending", dependencies=[Depends(require_key)])
def modify_pending(payload: ModifyPendingIn):
    ticket_str = str(payload.ticket).strip()
    if not ticket_str:
        raise HTTPException(status_code=422, detail="Thiếu ticket")
    if payload.new_entry <= 0 and payload.new_sl <= 0 and payload.new_tp <= 0:
        raise HTTPException(status_code=422, detail="Cần ít nhất Entry, SL hoặc TP mới")

    now = utc_now()
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM mt5_account_items WHERE (id=? OR ticket=?) AND is_pending=1",
            (ticket_str, ticket_str),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy lệnh chờ với ticket này")

        sym = row["symbol"]
        order_type = (payload.order_type or row["order_type"] or "").strip().upper()
        direction = row["direction"]

        entry_for_check = payload.new_entry if payload.new_entry > 0 else float(row["entry"])
        sl_for_check = payload.new_sl if payload.new_sl > 0 else float(row["sl"])
        tp_for_check = payload.new_tp if payload.new_tp > 0 else float(row["tp"])

        market_price = _get_latest_market_price(conn, sym, row["timeframe"] if row["timeframe"] != "MT5" else None)

        if order_type == "BUY_LIMIT" or (not order_type and direction == "BUY"):
            if market_price is not None and entry_for_check >= market_price:
                raise HTTPException(status_code=422, detail="BUY LIMIT yêu cầu Entry thấp hơn giá hiện tại")
            if sl_for_check > 0 and sl_for_check >= entry_for_check:
                raise HTTPException(status_code=422, detail="BUY LIMIT yêu cầu SL < Entry")
            if tp_for_check > 0 and tp_for_check <= entry_for_check:
                raise HTTPException(status_code=422, detail="BUY LIMIT yêu cầu TP > Entry")
        elif order_type == "SELL_LIMIT" or (not order_type and direction == "SELL"):
            if market_price is not None and entry_for_check <= market_price:
                raise HTTPException(status_code=422, detail="SELL LIMIT yêu cầu Entry cao hơn giá hiện tại")
            if sl_for_check > 0 and sl_for_check <= entry_for_check:
                raise HTTPException(status_code=422, detail="SELL LIMIT yêu cầu SL > Entry")
            if tp_for_check > 0 and tp_for_check >= entry_for_check:
                raise HTTPException(status_code=422, detail="SELL LIMIT yêu cầu TP < Entry")

        old_entry = payload.old_entry if payload.old_entry > 0 else float(row["entry"])
        old_sl = payload.old_sl if payload.old_sl > 0 else float(row["sl"])
        old_tp = payload.old_tp if payload.old_tp > 0 else float(row["tp"])

        existing = conn.execute(
            "SELECT request_id FROM pending_modify_requests WHERE status='pending' AND ticket=?",
            (ticket_str,),
        ).fetchone()
        if existing:
            conn.execute(
                "UPDATE pending_modify_requests SET new_entry=?, new_sl=?, new_tp=?, created_at=? "
                "WHERE request_id=?",
                (payload.new_entry, payload.new_sl, payload.new_tp, now, existing["request_id"]),
            )
            request_id = existing["request_id"]
        else:
            request_id = secrets.token_hex(10)
            conn.execute(
                "INSERT INTO pending_modify_requests(request_id,ticket,symbol,order_type,"
                "old_entry,old_sl,old_tp,new_entry,new_sl,new_tp,status,created_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)",
                (request_id, ticket_str, sym, order_type,
                 old_entry, old_sl, old_tp,
                 payload.new_entry, payload.new_sl, payload.new_tp, now),
            )
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("pending_modify_requested",
             f"ticket={ticket_str} {sym} {order_type} "
             f"Entry {old_entry}->{payload.new_entry} "
             f"SL {old_sl}->{payload.new_sl} "
             f"TP {old_tp}->{payload.new_tp}",
             now),
        )
    return {
        "ok": True,
        "request_id": request_id,
        "status": "pending",
        "ticket": ticket_str,
        "symbol": sym,
        "order_type": order_type,
    }


@app.get("/api/mt5/pending-modify-requests", dependencies=[Depends(require_key)])
def get_pending_modify_requests():
    with db() as conn:
        _expire_stale_pending_modifies(conn)
        rows = [dict(r) for r in conn.execute(
            "SELECT request_id, ticket, symbol, order_type, "
            "old_entry, old_sl, old_tp, new_entry, new_sl, new_tp "
            "FROM pending_modify_requests WHERE status='pending' ORDER BY created_at ASC LIMIT 20"
        ).fetchall()]
    return {"ok": True, "pending_modify_requests": rows}


@app.get("/api/mt5/poll", dependencies=[Depends(require_key)])
def poll_mt5_bridge(consumer: str = Query(default="mt5", min_length=2, max_length=40)):
    """One round-trip for all MT5 command queues."""
    manual = next_signal(consumer)
    close_items = _fetch_pending_close_requests()
    sltp = get_sltp_requests()
    pending_modify = get_pending_modify_requests()
    return {
        "ok": True,
        "signal": manual.get("signal"),
        "close_requests": close_items,
        "sltp_requests": sltp.get("sltp_requests", []),
        "pending_modify_requests": pending_modify.get("pending_modify_requests", []),
    }


@app.get("/api/mt5/pending-modify-requests/{request_id}", dependencies=[Depends(require_key)])
def get_pending_modify_request_status(request_id: str):
    req_id = request_id.strip()
    if not req_id:
        raise HTTPException(status_code=422, detail="Thiếu request_id")
    with db() as conn:
        _expire_stale_pending_modifies(conn)
        row = conn.execute(
            "SELECT request_id, ticket, symbol, order_type, "
            "old_entry, old_sl, old_tp, new_entry, new_sl, new_tp, "
            "status, created_at, acked_at, ok, message "
            "FROM pending_modify_requests WHERE request_id=?",
            (req_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy pending modify request")
        data = dict(row)
        data["ok"] = None if data["ok"] is None else bool(data["ok"])
    return {"ok": True, "request": data}


@app.post("/api/mt5/pending-modify-requests/ack", dependencies=[Depends(require_key)])
def ack_pending_modify_request(payload: PendingModifyAckIn):
    now = utc_now()
    with db() as conn:
        req_row = conn.execute(
            "SELECT * FROM pending_modify_requests WHERE request_id=?", (payload.request_id,)
        ).fetchone()
        if req_row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy pending modify request")
        conn.execute(
            "UPDATE pending_modify_requests SET status='acked',acked_at=?,ok=?,message=? "
            "WHERE request_id=?",
            (now, 1 if payload.ok else 0, payload.message, payload.request_id),
        )
        if payload.ok:
            ticket_target = (payload.ticket or req_row["ticket"] or "").strip()
            if ticket_target:
                if float(req_row["new_entry"]) > 0:
                    conn.execute(
                        "UPDATE mt5_account_items SET entry=?, updated_at=? WHERE (id=? OR ticket=?) AND is_pending=1",
                        (float(req_row["new_entry"]), now, ticket_target, ticket_target),
                    )
                if float(req_row["new_sl"]) > 0:
                    conn.execute(
                        "UPDATE mt5_account_items SET sl=?, updated_at=? WHERE (id=? OR ticket=?) AND is_pending=1",
                        (float(req_row["new_sl"]), now, ticket_target, ticket_target),
                    )
                if float(req_row["new_tp"]) > 0:
                    conn.execute(
                        "UPDATE mt5_account_items SET tp=?, updated_at=? WHERE (id=? OR ticket=?) AND is_pending=1",
                        (float(req_row["new_tp"]), now, ticket_target, ticket_target),
                    )
        conn.execute(
            "INSERT INTO events(event_type,message,created_at) VALUES(?,?,?)",
            ("pending_modify_ack",
             f"{payload.request_id} ticket={payload.ticket}: ok={payload.ok} {payload.message}".strip(),
             now),
        )
    return {"ok": True}


def _stable_trade_id(item: RealTradeItemIn) -> str:
    if item.id:
        return item.id
    if item.ticket is not None:
        return str(item.ticket).strip()
    raw = f"{item.symbol}|{item.direction}|{int(item.closed_at)}|{item.entry}|{item.volume}|{item.profit}"
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]
    return f"real-{digest}"


@app.post("/api/mt5/history", dependencies=[Depends(require_key)])
def update_real_history(payload: RealHistoryBatchIn):
    now = utc_now()
    with db() as conn:
        if payload.replace:
            conn.execute("DELETE FROM real_history")
        for item in payload.trades:
            ticket_str = str(item.ticket).strip() if item.ticket is not None else ""
            row_id = _stable_trade_id(item).strip()
            conn.execute(
                "INSERT OR REPLACE INTO real_history(id,ticket,symbol,timeframe,direction,entry,sl,tp,volume,profit,outcome,opened_at,closed_at,updated_at,close_price) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (row_id, ticket_str or row_id, item.symbol, item.timeframe or "—", item.direction,
                 item.entry, item.sl, item.tp, item.volume, item.profit, item.outcome or "CLOSED",
                 item.opened_at, item.closed_at, now, item.close_price),
            )
    return {"ok": True, "count": len(payload.trades), "updated_at": now}


@app.post("/api/heartbeat", dependencies=[Depends(require_key)])
def heartbeat(payload: HeartbeatIn):
    with db() as conn:
        conn.execute(
            "INSERT INTO heartbeats(component,status,details,updated_at) VALUES(?,?,?,?) "
            "ON CONFLICT(component) DO UPDATE SET status=excluded.status,details=excluded.details,updated_at=excluded.updated_at",
            (payload.component, payload.status, payload.details, utc_now()),
        )
    # Dùng chính heartbeat định kỳ đang có; không tạo thêm polling request.
    account_refresh_requested = False
    if payload.component == "MT5-Connector":
        with _account_refresh_lock:
            account_refresh_requested = _account_refresh_pending
    return {"ok": True, "account_refresh_requested": account_refresh_requested,
            "resync_token": f"{_BOOT_ID}-{_resync_seq}"}


@app.post("/api/scans", dependencies=[Depends(require_key)])
def update_scans(payload: ScanUpdateIn):
    now = utc_now()
    symbols_json = json.dumps(payload.symbols, ensure_ascii=True)
    with db() as conn:
        conn.execute(
            "INSERT INTO scan_status(component,symbols_json,updated_at) VALUES(?,?,?) "
            "ON CONFLICT(component) DO UPDATE SET symbols_json=excluded.symbols_json,updated_at=excluded.updated_at",
            (payload.component, symbols_json, now),
        )
    return {"ok": True, "component": payload.component, "symbol_count": len(payload.symbols),
            "updated_at": now}


_broker_offset_sec = 0


HIST_KEEP_DAYS = 14   # giữ HIST cũ tối đa 14 ngày trong bảng today_signals


def _today_signal_cutoff() -> int:
    """Mốc 00:00 hôm nay (GMT+7) quy về hệ giờ broker dùng cho signal_time."""
    start = datetime.now(_GMT7).replace(hour=0, minute=0, second=0, microsecond=0)
    return int(start.timestamp()) + _broker_offset_sec


@app.post("/api/today-signals", dependencies=[Depends(require_key)])
def update_today_signals(payload: TodaySignalsIn, background_tasks: BackgroundTasks):
    global _broker_offset_sec
    if payload.broker_offset_sec is not None:
        _broker_offset_sec = payload.broker_offset_sec
    cutoff = _today_signal_cutoff()
    now = utc_now()
    new_rt_signals = []
    active_rt_keys = []
    with db() as conn:
        for item in payload.signals:
            key = "|".join((item.symbol, item.timeframe, item.direction,
                            item.divergence, item.signal_type, str(item.signal_time)))
            if item.signal_type == "RT":
                active_rt_keys.append(key)
            existed = conn.execute("SELECT 1 FROM today_signals WHERE signal_key=?", (key,)).fetchone() is not None
            conn.execute(
                "INSERT INTO today_signals(signal_key,symbol,timeframe,direction,divergence,signal_type,"
                "signal_time,price1,price2,rsi1,rsi2,time1,time2,score,strength,strong_threshold,rsi_diff,"
                "volume_ratio,rejection_score,trend_bonus,distance_bars,current_rsi,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(signal_key) DO UPDATE SET "
                "price1=excluded.price1,price2=excluded.price2,rsi1=excluded.rsi1,rsi2=excluded.rsi2,"
                "time1=excluded.time1,time2=excluded.time2,score=excluded.score,strength=excluded.strength,"
                "strong_threshold=excluded.strong_threshold,rsi_diff=excluded.rsi_diff,volume_ratio=excluded.volume_ratio,"
                "rejection_score=excluded.rejection_score,trend_bonus=excluded.trend_bonus,"
                "distance_bars=excluded.distance_bars,current_rsi=excluded.current_rsi,updated_at=excluded.updated_at",
                (key, item.symbol, item.timeframe, item.direction, item.divergence, item.signal_type,
                 item.signal_time, item.price1, item.price2, item.rsi1, item.rsi2, item.time1, item.time2,
                 item.score, item.strength, item.strong_threshold, item.rsi_diff, item.volume_ratio,
                 item.rejection_score, item.trend_bonus, item.distance_bars, item.current_rsi, now),
            )
            if not existed and item.signal_type == "RT" and item.signal_time >= cutoff:
                new_rt_signals.append(item)

        # Dọn tín hiệu quá cũ (HIST cũ được giữ để chart vẽ phân kỳ gần nhất)
        conn.execute("DELETE FROM today_signals WHERE signal_time<?", (cutoff - HIST_KEEP_DAYS * 86400,))

        # Indicator publishes the current RT snapshot; remove superseded/invalid RT pivots.
        if active_rt_keys:
            placeholders = ",".join("?" for _ in active_rt_keys)
            conn.execute(
                f"DELETE FROM today_signals WHERE signal_type='RT' AND signal_time>=? "
                f"AND signal_key NOT IN ({placeholders})",
                (cutoff, *active_rt_keys),
            )
        else:
            conn.execute("DELETE FROM today_signals WHERE signal_type='RT' AND signal_time>=?", (cutoff,))

    with db() as conn:
        telegram_enabled_row = conn.execute(
            "SELECT telegram_notifications_enabled FROM settings WHERE id=1"
        ).fetchone()
        telegram_enabled = bool(telegram_enabled_row["telegram_notifications_enabled"]) if telegram_enabled_row else True

    # Gửi Telegram sau khi đã trả phản hồi cho EA
    telegram_queued = 0
    if telegram_enabled:
        for item in new_rt_signals:
            background_tasks.add_task(send_telegram_rt_signal, item)
            telegram_queued += 1
    return {
        "ok": True,
        "count": len(payload.signals),
        "new_realtime": len(new_rt_signals),
        "telegram_queued": telegram_queued,
        "telegram_configured": bool(TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID),
        "telegram_enabled": telegram_enabled,
        "updated_at": now,
    }


@app.post("/api/mt5/candles", dependencies=[Depends(require_key)])
def update_candles(payload: CandleBatchIn):
    now = utc_now()
    for tick_item in payload.ticks:
        _set_latest_tick(
            symbol=tick_item.symbol,
            bid=tick_item.bid,
            ask=tick_item.ask,
            last=tick_item.last,
            time_msc=tick_item.time_msc,
            source=tick_item.consumer_id,
        )
    ask_val = payload.resolved_ask
    rows = []
    for candle in payload.candles:
        if candle.high < max(candle.open, candle.close, candle.low) or candle.low > min(candle.open, candle.close, candle.high):
            raise HTTPException(status_code=422, detail="OHLC không hợp lệ")
        rows.append((
            payload.symbol, payload.timeframe, candle.time, candle.open,
            candle.high, candle.low, candle.close, candle.volume,
            payload.digits, payload.tick_size, payload.tick_value,
            payload.volume_min, payload.volume_max, payload.volume_step,
            ask_val,
        ))

    _symbol_digits[payload.symbol] = payload.digits
    prune_key = (payload.symbol, payload.timeframe)
    now_mono = time.monotonic()
    should_prune = (now_mono - _last_candle_prune_ts.get(prune_key, 0.0)) >= 30.0

    cache_key = (payload.symbol, payload.timeframe)
    with _candle_cache_lock:
        cache_missing = cache_key not in _candle_cache
    if cache_missing:
        with db() as conn:
            seed_rows = [dict(r) for r in conn.execute(
                "SELECT candle_time AS time,open,high,low,close,volume,digits,tick_size,tick_value,volume_min,volume_max,volume_step,ask "
                "FROM candles WHERE symbol=? AND timeframe=? ORDER BY candle_time DESC LIMIT ?",
                (payload.symbol, payload.timeframe, _CANDLE_CACHE_MAX),
            ).fetchall()]
        seed_rows.reverse()
    else:
        seed_rows = []
    with _candle_cache_lock:
        cached_rows = {int(item["time"]): item for item in (_candle_cache.get(cache_key) or seed_rows)}
        previous_latest_time = max(cached_rows.keys()) if cached_rows else 0
        for row in rows:
            cached_rows[int(row[2])] = {
                "time": int(row[2]), "open": row[3], "high": row[4], "low": row[5],
                "close": row[6], "volume": row[7], "digits": row[8], "tick_size": row[9],
                "tick_value": row[10], "volume_min": row[11], "volume_max": row[12],
                "volume_step": row[13], "ask": row[14],
            }
        _candle_cache[cache_key] = [cached_rows[t] for t in sorted(cached_rows)[-_CANDLE_CACHE_MAX:]]

    with db() as conn:
        conn.executemany(
            "INSERT INTO candles(symbol,timeframe,candle_time,open,high,low,close,volume,digits,tick_size,tick_value,volume_min,volume_max,volume_step,ask) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(symbol,timeframe,candle_time) DO UPDATE SET "
            "open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume,"
            "digits=excluded.digits,tick_size=excluded.tick_size,tick_value=excluded.tick_value,"
            "volume_min=excluded.volume_min,volume_max=excluded.volume_max,volume_step=excluded.volume_step,"
            "ask=COALESCE(excluded.ask, candles.ask)",
            rows,
        )
        if should_prune:
            _last_candle_prune_ts[prune_key] = now_mono
            conn.execute(
                "DELETE FROM candles WHERE symbol=? AND timeframe=? AND candle_time NOT IN "
                "(SELECT candle_time FROM candles WHERE symbol=? AND timeframe=? ORDER BY candle_time DESC LIMIT 2000)",
                (payload.symbol, payload.timeframe, payload.symbol, payload.timeframe),
            )
    # EA chỉ cần previous_latest_time (phát hiện hổng nến); bỏ các trường còn lại.
    return {"ok": True, "received": len(rows), "previous_latest_time": previous_latest_time}


@app.post("/api/mt5/commissions", dependencies=[Depends(require_key)])
def update_commissions(payload: CommissionBatchIn):
    received = utc_now()
    rows = [
        (payload.account_id, item.symbol, item.commission_per_lot,
         item.swap_long, item.swap_short, item.contract_size,
         item.tick_value, item.point_size, item.source_updated_at, received)
        for item in payload.items
    ]
    with db() as conn:
        conn.executemany(
            "INSERT INTO symbol_commissions(account_id,symbol,commission_per_lot,swap_long,swap_short,"
            "contract_size,tick_value,point_size,source_updated_at,received_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(account_id,symbol) DO UPDATE SET "
            "commission_per_lot=excluded.commission_per_lot,swap_long=excluded.swap_long,"
            "swap_short=excluded.swap_short,contract_size=excluded.contract_size,"
            "tick_value=excluded.tick_value,point_size=excluded.point_size,"
            "source_updated_at=excluded.source_updated_at,received_at=excluded.received_at",
            rows,
        )
    return {"ok": True, "account_id": payload.account_id,
            "received": len(rows), "received_at": received}


@app.get("/api/mt5/commissions", dependencies=[Depends(require_key)])
def get_commissions(symbol: str | None = Query(default=None, min_length=3, max_length=32)):
    sql = (
        "SELECT account_id,symbol,commission_per_lot,swap_long,swap_short,"
        "contract_size,tick_value,point_size,source_updated_at,received_at "
        "FROM symbol_commissions"
    )
    params: tuple = ()
    if symbol:
        sql += " WHERE symbol=?"
        params = (symbol.strip().upper(),)
    sql += " ORDER BY received_at DESC, account_id"
    with db() as conn:
        rows = [dict(row) for row in conn.execute(sql, params).fetchall()]
    return {"ok": True, "items": rows}


@app.get("/api/chart/data", dependencies=[Depends(require_key)])
def chart_data(
    symbol: str = Query(min_length=3, max_length=32),
    timeframe: Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"] = Query(default="M15"),
    limit: int = Query(default=500, ge=1, le=2000),
    since_time: int | None = Query(default=None, ge=0),
):
    symbol = symbol.strip().upper()
    cache_key = (symbol, timeframe)
    with _candle_cache_lock:
        cached = _candle_cache.get(cache_key)
        if cached is not None:
            if since_time is not None:
                # Cache đã sắp xếp theo time: tìm vị trí bắt đầu bằng binary search,
                # đồng thời giới hạn số nến để payload không phình khi offline lâu.
                lo, hi = 0, len(cached)
                while lo < hi:
                    mid = (lo + hi) // 2
                    if int(cached[mid]["time"]) < since_time:
                        lo = mid + 1
                    else:
                        hi = mid
                candles = [dict(c) for c in cached[lo:lo + limit]]
            else:
                candles = [dict(c) for c in cached[-limit:]]
        else:
            candles = None
    if candles is None:
        # Cache miss (ví dụ Render vừa restart): nạp lịch sử một lần vào RAM,
        # kể cả khi trình duyệt đã có IndexedDB và chỉ yêu cầu since_time.
        with db() as conn:
            seed_rows = [dict(r) for r in conn.execute(
                "SELECT candle_time AS time,open,high,low,close,volume,digits,tick_size,tick_value,volume_min,volume_max,volume_step,ask "
                "FROM candles WHERE symbol=? AND timeframe=? ORDER BY candle_time DESC LIMIT ?",
                (symbol, timeframe, _CANDLE_CACHE_MAX),
            ).fetchall()]
        seed_rows.reverse()
        latest_candle = dict(seed_rows[-1]) if seed_rows else None
        with _candle_cache_lock:
            # MT5 có thể vừa cập nhật cache trong lúc đọc SQLite; không ghi đè cache mới hơn.
            current = _candle_cache.get(cache_key)
            if current is None:
                # Không lưu mã không tồn tại, tránh RAM phình khi bot gửi symbol ngẫu nhiên.
                if seed_rows:
                    _candle_cache[cache_key] = seed_rows
                cached = seed_rows
            else:
                cached = current
                latest_candle = dict(cached[-1]) if cached else None
        if since_time is not None:
            start_idx = 0
            lo, hi = 0, len(cached)
            while lo < hi:
                mid = (lo + hi) // 2
                if int(cached[mid]["time"]) < since_time:
                    lo = mid + 1
                else:
                    hi = mid
            start_idx = lo
            candles = [dict(c) for c in cached[start_idx:start_idx + limit]]
        else:
            candles = [dict(c) for c in cached[-limit:]]
    else:
        with _candle_cache_lock:
            latest_candle = dict(cached[-1]) if cached else None

    with db() as conn:
        signals = [dict(r) for r in conn.execute(
            "SELECT symbol,timeframe,direction,divergence,signal_type,signal_time,price1,price2,rsi1,rsi2,time1,time2,"
            "score,strength,strong_threshold,rsi_diff,volume_ratio,rejection_score,trend_bonus,distance_bars,current_rsi "
            "FROM today_signals WHERE symbol=? AND timeframe=? AND signal_time>=? "
            "ORDER BY signal_time DESC LIMIT 200",
            (symbol, timeframe, _today_signal_cutoff()),
        ).fetchall()]
        _cutoff_today = _today_signal_cutoff()
        hist_signals = [dict(r) for r in conn.execute(
            "SELECT symbol,timeframe,direction,divergence,signal_type,signal_time,price1,price2,rsi1,rsi2,time1,time2,"
            "score,strength,strong_threshold,rsi_diff,volume_ratio,rejection_score,trend_bonus,distance_bars,current_rsi "
            "FROM today_signals WHERE symbol=? AND timeframe=? AND signal_type='HIST' "
            "AND signal_time<? AND signal_time>=? ORDER BY signal_time DESC LIMIT 6",
            (symbol, timeframe, _cutoff_today, _cutoff_today - HIST_KEEP_DAYS * 86400),
        ).fetchall()]
        ask_val = _get_latest_symbol_ask(conn, symbol, timeframe)

    cached_tick = _get_cached_tick(symbol, max_age_sec=30.0)
    bid_val = cached_tick["bid"] if (cached_tick and cached_tick.get("bid")) else (latest_candle["close"] if latest_candle else None)
    meta = {
        "digits": latest_candle["digits"], "tick_size": latest_candle["tick_size"],
        "tick_value": latest_candle["tick_value"], "volume_min": latest_candle["volume_min"],
        "volume_max": latest_candle["volume_max"], "volume_step": latest_candle["volume_step"],
    } if latest_candle else {
        "digits": 5, "tick_size": 0.00001, "tick_value": 0,
        "volume_min": 0, "volume_max": 0, "volume_step": 0,
    }
    return {
        "mode": "REAL_ONLY",
        "symbol": symbol,
        "timeframe": timeframe,
        **meta,
        "bid": bid_val,
        "ask": ask_val,
        "ask_price": ask_val,
        "candles": candles,
        "signals": signals,
        "hist_signals": hist_signals,
        "broker_offset_sec": _broker_offset_sec,
        "server_time": utc_now(),
    }


@app.get("/api/dashboard", dependencies=[Depends(require_key)])
def dashboard_data():
    _cleanup_recently_acked()
    with db() as conn:
        _expire_stale_pending_modifies(conn)
        mt5_accounts = _format_account_rows(conn.execute(
            "SELECT * FROM mt5_account_info ORDER BY updated_at DESC"
        ).fetchall())
        signals = [dict(r) for r in conn.execute(
            "SELECT id,symbol,timeframe,direction,order_type,entry,sl,tp,score,source,status,created_at,ack_status,ack_message "
            "FROM signals ORDER BY created_at DESC LIMIT 100").fetchall()]
        mt5_account_items = [dict(r) for r in conn.execute(
            "SELECT id,ticket,symbol,timeframe,direction,entry,sl,tp,volume,profit,opened_at,"
            "is_pending,order_type,magic,comment,source,updated_at "
            "FROM mt5_account_items ORDER BY opened_at DESC").fetchall()]
        mt5_positions = [
            {**p, "read_only": False, "origin": p["source"]}
            for p in mt5_account_items if not p["is_pending"]
        ]
        mt5_pending_orders = [
            {**p, "read_only": False, "origin": p["source"],
             "status": "Đang chờ trên MT5"}
            for p in mt5_account_items if p["is_pending"]
        ]
        recent_pending_modifies = [dict(r) for r in conn.execute(
            "SELECT request_id, ticket, symbol, order_type, old_entry, old_sl, old_tp, "
            "new_entry, new_sl, new_tp, status, created_at, acked_at, ok, message "
            "FROM pending_modify_requests ORDER BY created_at DESC LIMIT 30"
        ).fetchall()]
        for item in recent_pending_modifies:
            item["ok"] = None if item["ok"] is None else bool(item["ok"])
        snapshot_state = conn.execute(
            "SELECT updated_at FROM heartbeats WHERE component='mt5-account-snapshot'"
        ).fetchone()
        mt5_snapshot_updated_at = snapshot_state["updated_at"] if snapshot_state else None
        real_history = [dict(r) for r in conn.execute(
            "SELECT id,ticket,symbol,timeframe,direction,entry,sl,tp,volume,profit,outcome,opened_at,closed_at,close_price "
            "FROM real_history ORDER BY closed_at DESC LIMIT 200").fetchall()]
        heartbeats = [dict(r) for r in conn.execute(
            "SELECT component,status,details,updated_at FROM heartbeats ORDER BY component").fetchall()]
        for item in heartbeats:
            try:
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(item["updated_at"])).total_seconds()
            except Exception:
                age = 0
            item["age_seconds"] = int(max(0, age))
            if age > 45 and item["status"] == "online":
                item["status"] = "stale"
        counts = {r["status"]: r["n"] for r in conn.execute(
            "SELECT status,COUNT(*) AS n FROM signals WHERE status!='completed' GROUP BY status").fetchall()}
        counts["completed"] = conn.execute(
            "SELECT COUNT(*) FROM signals WHERE status='completed' AND ack_status='PLACED'"
        ).fetchone()[0]
        counts["rejected"] = conn.execute(
            "SELECT COUNT(*) FROM signals WHERE status='completed' AND ack_status='REJECTED'"
        ).fetchone()[0]
        counts["errors"] = conn.execute(
            "SELECT COUNT(*) FROM signals WHERE status='completed' AND ack_status='ERROR'"
        ).fetchone()[0]
        scans = [dict(r) for r in conn.execute(
            "SELECT component,symbols_json,updated_at FROM scan_status ORDER BY component").fetchall()]
        for item in scans:
            try:
                item["symbols"] = json.loads(item.pop("symbols_json"))
            except Exception:
                item["symbols"] = []
                item.pop("symbols_json", None)
            try:
                age = (datetime.now(timezone.utc) - datetime.fromisoformat(item["updated_at"])).total_seconds()
            except Exception:
                age = 0
            item["age_seconds"] = int(max(0, age))
            item["active"] = age <= 30 and len(item["symbols"]) > 0
            if age > 30:
                item["symbols"] = []
        events = [dict(r) for r in conn.execute(
            "SELECT event_type,message,created_at FROM events ORDER BY id DESC LIMIT 30").fetchall()]
        today_signals = [dict(r) for r in conn.execute(
            "SELECT symbol,timeframe,direction,divergence,signal_type,signal_time,price1,price2,rsi1,rsi2,time1,time2,"
            "score,strength,strong_threshold,rsi_diff,volume_ratio,rejection_score,trend_bonus,distance_bars,current_rsi "
            "FROM today_signals WHERE signal_time>=? ORDER BY signal_time DESC LIMIT 200",
            (_today_signal_cutoff(),)).fetchall()]
        settings_row = conn.execute("SELECT * FROM settings WHERE id=1").fetchone()
        settings_dict = _settings_row_to_dict(settings_row) if settings_row else {}
        news_status = evaluate_news_filter(settings_dict)
    return {
        "mode": "REAL_ONLY",
        "mt5_accounts": mt5_accounts,
        "latest_ticks": _get_all_cached_ticks(),
        "signals": signals,
        "today_signals": today_signals,
        "broker_offset_sec": _broker_offset_sec,
        "mt5_positions": mt5_positions,
        "mt5_pending_orders": mt5_pending_orders,
        "recent_pending_modifies": recent_pending_modifies,
        "mt5_snapshot_updated_at": mt5_snapshot_updated_at,
        "real_history": real_history,
        "mt5_history": real_history,
        "heartbeats": heartbeats,
        "scan_status": scans,
        "symbol_digits": dict(_symbol_digits),
        "counts": counts,
        "events": events,
        "settings": settings_dict,
        "news_status": news_status,
        "server_time": utc_now(),
    }
