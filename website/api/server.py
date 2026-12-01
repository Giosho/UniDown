#!/usr/bin/env python3
"""UniDown site backend: likes, star ratings and a private feedback inbox.

Standard library only (http.server + sqlite3). nginx proxies /api/ to this process.
Behind VirtualBox NAT every visitor shares one source IP, so abuse limits are
cookie based plus a global cap instead of per-IP.
"""
import html
import json
import os
import secrets
import sqlite3
import threading
import time
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

DB_PATH = os.environ.get("UNIDOWN_DB", "/var/lib/unidown/data.db")
ADMIN_TOKEN = os.environ.get("UNIDOWN_ADMIN_TOKEN", "")
PORT = int(os.environ.get("UNIDOWN_PORT", "5000"))
MAX_BODY = 4096

_lock = threading.Lock()
_recent = {}          # visitor -> [timestamps of feedback posts]
_global_posts = []    # timestamps of all feedback posts


def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def init_db():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    with db() as con:
        con.execute("CREATE TABLE IF NOT EXISTS likes (visitor TEXT PRIMARY KEY, ts INTEGER)")
        con.execute(
            "CREATE TABLE IF NOT EXISTS feedback ("
            "id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, name TEXT, "
            "rating INTEGER, message TEXT)")


def stats(visitor=None):
    with db() as con:
        likes = con.execute("SELECT COUNT(*) FROM likes").fetchone()[0]
        row = con.execute(
            "SELECT AVG(rating), COUNT(*) FROM feedback WHERE rating BETWEEN 1 AND 5").fetchone()
        liked = bool(visitor) and con.execute(
            "SELECT 1 FROM likes WHERE visitor=?", (visitor,)).fetchone() is not None
    return {
        "likes": likes,
        "liked": liked,
        "ratingAvg": round(row[0], 1) if row[0] else None,
        "ratingCount": row[1],
    }


def allow_feedback(visitor):
    now = time.time()
    with _lock:
        _global_posts[:] = [t for t in _global_posts if now - t < 3600]
        mine = [t for t in _recent.get(visitor, []) if now - t < 3600]
        _recent[visitor] = mine
        if len(_global_posts) >= 60 or len(mine) >= 3:
            return False
        mine.append(now)
        _global_posts.append(now)
        return True


class Handler(BaseHTTPRequestHandler):
    server_version = "UniDownApi"

    def log_message(self, fmt, *args):  # keep journald quiet
        pass

    # ---- helpers ---------------------------------------------------------
    def visitor(self):
        jar = cookies.SimpleCookie(self.headers.get("Cookie", ""))
        if "ud_v" in jar and 8 <= len(jar["ud_v"].value) <= 64:
            return jar["ud_v"].value, False
        return secrets.token_urlsafe(18), True

    def send(self, code, body, ctype="application/json", visitor=None, new_cookie=False):
        data = body if isinstance(body, bytes) else body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if visitor and new_cookie:
            secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
            self.send_header(
                "Set-Cookie",
                f"ud_v={visitor}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax{secure}")
        self.end_headers()
        self.wfile.write(data)

    def json(self, code, obj, visitor=None, new_cookie=False):
        self.send(code, json.dumps(obj), visitor=visitor, new_cookie=new_cookie)

    def read_json(self):
        if "application/json" not in self.headers.get("Content-Type", ""):
            return None
        try:
            n = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return None
        if n <= 0 or n > MAX_BODY:
            return None
        try:
            obj = json.loads(self.rfile.read(n))
        except (ValueError, UnicodeDecodeError):
            return None
        return obj if isinstance(obj, dict) else None

    # ---- routes ----------------------------------------------------------
    def do_GET(self):
        url = urlparse(self.path)
        v, fresh = self.visitor()

        if url.path == "/api/stats":
            return self.json(200, stats(v), v, fresh)

        if url.path == "/api/admin":
            key = parse_qs(url.query).get("key", [""])[0]
            if not ADMIN_TOKEN or not secrets.compare_digest(key, ADMIN_TOKEN):
                return self.send(403, "Forbidden", "text/plain")
            return self.send(200, self.admin_page(), "text/html")

        self.send(404, "Not found", "text/plain")

    def do_POST(self):
        url = urlparse(self.path)
        v, fresh = self.visitor()

        if url.path == "/api/like":
            with db() as con:
                if con.execute("SELECT 1 FROM likes WHERE visitor=?", (v,)).fetchone():
                    con.execute("DELETE FROM likes WHERE visitor=?", (v,))
                else:
                    con.execute("INSERT INTO likes VALUES (?, ?)", (v, int(time.time())))
            return self.json(200, stats(v), v, fresh)

        if url.path == "/api/feedback":
            body = self.read_json()
            if body is None:
                return self.json(400, {"error": "Invalid request."}, v, fresh)

            if str(body.get("website", "")).strip():       # honeypot field: bots fill it in
                return self.json(200, {"ok": True}, v, fresh)

            message = str(body.get("message", "")).strip()[:1500]
            name = str(body.get("name", "")).strip()[:60]
            try:
                rating = int(body.get("rating", 0))
            except (TypeError, ValueError):
                rating = 0
            rating = rating if 1 <= rating <= 5 else 0

            if len(message) < 3 and not rating:
                return self.json(400, {"error": "Write a message or pick a rating."}, v, fresh)
            if not allow_feedback(v):
                return self.json(429, {"error": "Too many messages. Try again later."}, v, fresh)

            with db() as con:
                con.execute(
                    "INSERT INTO feedback (ts, name, rating, message) VALUES (?,?,?,?)",
                    (int(time.time()), name, rating, message))
            return self.json(200, {"ok": True, **stats(v)}, v, fresh)

        self.send(404, "Not found", "text/plain")

    def admin_page(self):
        with db() as con:
            rows = con.execute("SELECT * FROM feedback ORDER BY id DESC LIMIT 500").fetchall()
        s = stats()
        items = []
        for r in rows:
            when = time.strftime("%Y-%m-%d %H:%M", time.localtime(r["ts"]))
            stars = ("&#9733;" * r["rating"]) if r["rating"] else "&mdash;"
            items.append(
                f"<div class=c><b>{html.escape(r['name'] or 'Anonymous')}</b> "
                f"<span>{stars}</span> <small>{when}</small>"
                f"<p>{html.escape(r['message'])}</p></div>")
        avg = s["ratingAvg"] if s["ratingAvg"] else "-"
        return (
            "<!doctype html><meta charset=utf-8><title>UniDown feedback</title>"
            "<meta name=viewport content='width=device-width,initial-scale=1'>"
            "<style>body{font:15px system-ui;background:#16161c;color:#f2f2f7;max-width:720px;margin:30px auto;padding:0 16px}"
            ".c{background:#20202a;border:1px solid #32323f;border-radius:12px;padding:12px 16px;margin:10px 0}"
            "span{color:#ffc857}small{color:#9a9aae;float:right}p{white-space:pre-wrap;margin:6px 0 0}</style>"
            f"<h2>UniDown feedback</h2><p>{s['likes']} likes &middot; average rating {avg} "
            f"({s['ratingCount']} ratings) &middot; {len(rows)} messages</p>" + "".join(items))


if __name__ == "__main__":
    init_db()
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
