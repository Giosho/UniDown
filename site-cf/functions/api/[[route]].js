// UniDown site backend on Cloudflare Pages Functions + D1.
// Routes: GET /api/stats, POST /api/like, POST /api/feedback, GET /api/admin?key=...
// Real visitor IPs are available here (CF-Connecting-IP), so abuse limits are per IP.

const HOUR = 3600;

const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });

const now = () => Math.floor(Date.now() / 1000);

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function visitorFrom(request) {
  const m = /(?:^|;\s*)ud_v=([A-Za-z0-9_-]{8,64})/.exec(request.headers.get("Cookie") || "");
  if (m) return { id: m[1], fresh: false };
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { id, fresh: true };
}

function cookieHeader(v) {
  return v.fresh
    ? { "Set-Cookie": `ud_v=${v.id}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax` }
    : {};
}

async function stats(db, visitor) {
  const likes = (await db.prepare("SELECT COUNT(*) AS n FROM likes").first()).n;
  const r = await db
    .prepare("SELECT AVG(rating) AS a, COUNT(*) AS n FROM feedback WHERE rating BETWEEN 1 AND 5")
    .first();
  const liked = visitor
    ? !!(await db.prepare("SELECT 1 AS x FROM likes WHERE visitor = ?").bind(visitor).first())
    : false;
  return {
    likes,
    liked,
    ratingAvg: r.a ? Math.round(r.a * 10) / 10 : null,
    ratingCount: r.n,
  };
}

// Records the action and says whether this IP is still under its hourly limit.
async function underLimit(db, ip, kind, max) {
  const since = now() - HOUR;
  const { n } = await db
    .prepare("SELECT COUNT(*) AS n FROM events WHERE kind = ? AND ip = ? AND ts > ?")
    .bind(kind, ip, since)
    .first();
  if (n >= max) return false;
  await db.prepare("INSERT INTO events (ip, kind, ts) VALUES (?, ?, ?)").bind(ip, kind, now()).run();
  // keep the table small
  await db.prepare("DELETE FROM events WHERE ts < ?").bind(since - HOUR).run();
  return true;
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function adminPage(db) {
  const { results } = await db.prepare("SELECT * FROM feedback ORDER BY id DESC LIMIT 500").all();
  const s = await stats(db, null);
  const items = results
    .map((r) => {
      const when = new Date(r.ts * 1000).toISOString().replace("T", " ").slice(0, 16);
      const stars = r.rating ? "&#9733;".repeat(r.rating) : "&mdash;";
      return `<div class=c><b>${esc(r.name || "Anonymous")}</b> <span>${stars}</span> <small>${when} UTC</small><p>${esc(r.message)}</p></div>`;
    })
    .join("");
  const avg = s.ratingAvg ?? "-";
  return (
    "<!doctype html><meta charset=utf-8><title>UniDown feedback</title>" +
    "<meta name=viewport content='width=device-width,initial-scale=1'>" +
    "<style>body{font:15px system-ui;background:#16161c;color:#f2f2f7;max-width:720px;margin:30px auto;padding:0 16px}" +
    ".c{background:#20202a;border:1px solid #32323f;border-radius:12px;padding:12px 16px;margin:10px 0}" +
    "span{color:#ffc857}small{color:#9a9aae;float:right}p{white-space:pre-wrap;margin:6px 0 0}</style>" +
    `<h2>UniDown feedback</h2><p>${s.likes} likes &middot; average rating ${avg} (${s.ratingCount} ratings) &middot; ${results.length} messages</p>` +
    items
  );
}

async function readJson(request) {
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) return null;
  const text = await request.text();
  if (!text || text.length > 4096) return null;
  try {
    const o = JSON.parse(text);
    return o && typeof o === "object" && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

export async function onRequest({ request, env }) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  const ip = await sha256(request.headers.get("CF-Connecting-IP") || "unknown");
  const v = visitorFrom(request);
  const ck = cookieHeader(v);

  if (request.method === "GET" && path === "/api/stats") {
    return json(await stats(db, v.id), 200, ck);
  }

  if (request.method === "GET" && path === "/api/admin") {
    const key = url.searchParams.get("key") || "";
    const secret = (env.ADMIN_TOKEN || "").trim(); // tolerate a trailing newline from `secret put`
    const ok = secret && (await sha256(key.trim())) === (await sha256(secret));
    if (!ok) return new Response("Forbidden", { status: 403 });
    return new Response(await adminPage(db), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (request.method === "POST" && path === "/api/like") {
    const had = await db.prepare("SELECT 1 AS x FROM likes WHERE visitor = ?").bind(v.id).first();
    if (had) {
      await db.prepare("DELETE FROM likes WHERE visitor = ?").bind(v.id).run();
    } else {
      if (!(await underLimit(db, ip, "like", 20))) {
        return json({ error: "Too many requests. Try again later." }, 429, ck);
      }
      await db.prepare("INSERT INTO likes (visitor, ts) VALUES (?, ?)").bind(v.id, now()).run();
    }
    return json(await stats(db, v.id), 200, ck);
  }

  if (request.method === "POST" && path === "/api/feedback") {
    const body = await readJson(request);
    if (!body) return json({ error: "Invalid request." }, 400, ck);

    if (String(body.website || "").trim()) return json({ ok: true }, 200, ck); // honeypot

    const message = String(body.message || "").trim().slice(0, 1500);
    const name = String(body.name || "").trim().slice(0, 60);
    let rating = parseInt(body.rating, 10);
    if (!(rating >= 1 && rating <= 5)) rating = 0;

    if (message.length < 3 && !rating) {
      return json({ error: "Write a message or pick a rating." }, 400, ck);
    }
    if (!(await underLimit(db, ip, "feedback", 5))) {
      return json({ error: "Too many messages. Try again later." }, 429, ck);
    }
    await db
      .prepare("INSERT INTO feedback (ts, name, rating, message) VALUES (?, ?, ?, ?)")
      .bind(now(), name, rating, message)
      .run();
    return json({ ok: true, ...(await stats(db, v.id)) }, 200, ck);
  }

  return json({ error: "Not found" }, 404, ck);
}
