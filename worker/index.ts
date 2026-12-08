import { HOME_KEY, PARKS } from "../src/lib/parks";
// Serves the data API from R2 (gzipped JSON, KV as fallback) and everything else from the built site.
//
//   GET /data/index.json        list of pitchers (no pitch rows)
//   GET /data/pitcher/<id>.json one pitcher with all tracked pitches
//
// If KV holds no data yet (a fresh deploy), the sample file bundled with the site is
// split up and served instead, so the app always has something to show.

interface Env {
  DATA: KVNamespace;
  BUCKET?: R2Bucket;       // pitch data (gzipped JSON objects); KV is the fallback for older uploads
  ASSETS: Fetcher;
  AWRE_API_KEY?: string;   // set in the Worker's Settings > Variables and Secrets; never in code
  AWRE_TEAM_ID?: string;   // defaults to WVU's id below
  AWRE_BASE?: string;
}

const AWRE_TEAM = "74632";
const AWRE_BASE = "https://api.awresports.com/api/exchange/v2";

/**
 * AWRE lookups, with the key kept on the server.
 *   GET /api/awre/pitch/<PitchUID>  ->  { pitch, clips }   (the pitch record and its camera angles)
 * Results are cached in KV for a day so repeat views don't hit AWRE.
 */
async function awre(env: Env, pathname: string): Promise<Response> {
  if (!env.AWRE_API_KEY) return json({ error: "AWRE is not connected yet (no API key on the server)." }, 503);
  const m = pathname.match(/^\/api\/awre\/pitch\/([^/]+)$/);
  if (!m) return json({ error: "Not found." }, 404);
  const uid = decodeURIComponent(m[1]);
  const cacheKey = `awre:pitch:${uid}`;
  const cached = await kvGet(env, cacheKey, "text");
  if (cached) return new Response(cached, { headers: JSON_HEADERS });

  const team = env.AWRE_TEAM_ID ?? AWRE_TEAM;
  // The collection sends only the key; extra headers (an Accept header, say) get a 406 back.
  const headers = { Authorization: `Api-Key ${env.AWRE_API_KEY}` };
  const bases = env.AWRE_BASE ? [env.AWRE_BASE] : [AWRE_BASE, AWRE_BASE.replace("https://api.", "https://www.")];
  let p: Response | null = null, base = bases[0];
  let firstFail: { status: number; text: string } | null = null;
  for (const b of bases) {
    const r = await fetch(`${b}/team/${team}/pitchuid/${encodeURIComponent(uid)}`, { headers });
    // the www host answers unknown API paths with its web page (HTML, 200): that's not an answer
    if (r.ok && /text\/html/i.test(r.headers.get("content-type") ?? "")) continue;
    p = r; base = b;
    if (r.ok || r.status === 404) break;
    if (r.status === 406 && /does not exist/i.test(await r.clone().text())) { p = new Response(null, { status: 404 }); break; }   // AWRE's "Pitch UID does not exist"
    if (!firstFail) firstFail = { status: r.status, text: (await r.clone().text()).slice(0, 300) };
  }
  if (firstFail && (!p || !p.ok) && p?.status !== 404) return json({ error: `AWRE pitch lookup failed (HTTP ${firstFail.status}).`, detail: firstFail.text, clips: [] }, 502);
  if (p?.status === 404) return json({ error: "AWRE has no record of this pitch.", notFound: true, clips: [] }, 404);
  if (!p || !p.ok) return json({ error: `AWRE pitch lookup failed (HTTP ${p?.status}).`, detail: (await p?.text())?.slice(0, 300) }, 502);
  const ptxt = await p.text();
  let pitch: { pitch?: { pitch_id?: number } };
  try { pitch = JSON.parse(ptxt); } catch { return json({ error: "AWRE sent back something that isn't pitch data.", detail: ptxt.slice(0, 300), notFound: true, clips: [] }, 404); }
  const pitchId = pitch.pitch?.pitch_id;
  if (!pitchId) return json({ error: "AWRE has no video record for this pitch.", pitch }, 404);
  const a = await fetch(`${base}/team/${team}/clip/ph_${pitchId}/angles`, { headers });
  if (!a.ok) return json({ error: `AWRE clip lookup failed (HTTP ${a.status}).`, detail: (await a.text()).slice(0, 300) }, 502);
  const atxt = await a.text();
  let angles: { clips?: unknown[] };
  try { angles = JSON.parse(atxt); } catch { return json({ error: "AWRE sent back something that isn't clip data.", detail: atxt.slice(0, 300), clips: [] }, 502); }
  const body = JSON.stringify({ pitch: pitch.pitch, clips: angles.clips ?? [] });
  await kvPut(env, cacheKey, body, { expirationTtl: 86400 });
  return new Response(body, { headers: JSON_HEADERS });
}

/**
 * Weather at WVU's ballpark for one hour, from Open-Meteo (free, no key): the archive for dates older than a week,
 * the forecast API (which also serves the last few days) otherwise. Cached in KV by hour.
 *   GET /api/weather?t=<ISO UTC time>[&park=<key from src/lib/parks.ts>]  ->  { tempF, rh, pressureHpa, windMph, windFromDeg, gustMph, gustMaxMph, dirSpread (speed-weighted circular SD of direction over first pitch + 3 h, degrees), window, code, desc, airDensity (lb/ft³), elevationM, park }
 * No park = Morgantown.
 * Air density uses station pressure (already at the park's elevation), temperature and humidity.
 */
const WX_DESC = (c: number) => c === 0 ? "Clear" : c <= 2 ? "Partly cloudy" : c === 3 ? "Overcast" : c <= 48 ? "Fog" : c <= 57 ? "Drizzle"
  : c <= 67 ? "Rain" : c <= 77 ? "Snow" : c <= 82 ? "Showers" : c <= 86 ? "Snow showers" : "Thunderstorm";
async function weather(env: Env, request: Request): Promise<Response> {
  const sp = new URL(request.url).searchParams;
  const t = sp.get("t") ?? "";
  const parkK = (sp.get("park") || HOME_KEY).toLowerCase();
  const PARK = PARKS[parkK];
  if (!PARK) return json({ error: "Park not on file." }, 404);
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : t.replace(" ", "T") + "Z");
  if (Number.isNaN(ms)) return json({ error: "Bad time." }, 400);
  const hour = new Date(Math.round(ms / 3600000) * 3600000).toISOString().slice(0, 13);   // nearest hour, UTC
  const key = `wx:v3:${parkK === "monogaliacounty" ? HOME_KEY : parkK}:${hour}`;   // v2: ballpark coordinates corrected (v1 used a point 100 m lower)
  const hit = await kvGet(env, key, "text");
  if (hit) return new Response(hit, { headers: JSON_HEADERS });
  const day = hour.slice(0, 10), day2 = new Date(ms + 86400000).toISOString().slice(0, 10);
  const recent = Date.now() - ms < 7 * 86400000;
  const base = recent ? "https://api.open-meteo.com/v1/forecast" : "https://archive-api.open-meteo.com/v1/archive";
  const q = `latitude=${PARK.lat}&longitude=${PARK.lon}&start_date=${day}&end_date=${day2}&timezone=GMT&temperature_unit=fahrenheit&wind_speed_unit=mph`
    + "&hourly=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code";
  let r = await fetch(`${base}?${q}`);
  if (!r.ok && r.status === 400) r = await fetch(`${base}?${q.replace(`end_date=${day2}`, `end_date=${day}`)}`);
  if (!r.ok) return json({ error: `Weather lookup failed (HTTP ${r.status}).` }, 502);
  const d = (await r.json()) as { hourly?: Record<string, (number | string | null)[]> };
  const h = d.hourly; const i = h?.time?.findIndex((x) => String(x).slice(0, 13) === hour) ?? -1;
  if (!h || i < 0 || h.temperature_2m[i] == null) return json({ error: "No weather for that hour." }, 404);
  const tempF = Number(h.temperature_2m[i]), rh = Number(h.relative_humidity_2m[i]), p = Number(h.surface_pressure[i]);
  const tc = ((tempF - 32) * 5) / 9, tk = tc + 273.15;
  const pv = (rh / 100) * 6.1078 * Math.pow(10, (7.5 * tc) / (tc + 237.3));        // hPa
  const rho = ((p - pv) * 100) / (287.058 * tk) + (pv * 100) / (461.495 * tk);      // kg/m³
  const code = Number(h.weather_code[i]);
  const win: { mph: number; gust: number; from: number }[] = [];
  for (let j = i; j < Math.min(i + 4, h.time.length); j++) {
    const w = Number(h.wind_speed_10m[j]), g = Number(h.wind_gusts_10m?.[j]), f = Number(h.wind_direction_10m[j]);
    if (h.wind_speed_10m[j] != null && h.wind_direction_10m[j] != null) win.push({ mph: w, gust: h.wind_gusts_10m?.[j] != null ? g : NaN, from: f });
  }
  const sw = win.reduce((a, x) => a + x.mph, 0);
  const ux = win.reduce((a, x) => a + x.mph * Math.sin((x.from * Math.PI) / 180), 0), uy = win.reduce((a, x) => a + x.mph * Math.cos((x.from * Math.PI) / 180), 0);
  const R = sw > 0 ? Math.min(1, Math.hypot(ux, uy) / sw) : 1;
  const dirSpread = win.length >= 2 && sw > 0 ? Math.round((Math.sqrt(-2 * Math.log(Math.max(R, 1e-6))) * 180) / Math.PI) : null;
  const gusts = win.map((x) => x.gust).filter(Number.isFinite);
  const gustMph = h.wind_gusts_10m?.[i] != null ? Number(h.wind_gusts_10m[i]) : null;
  const body = JSON.stringify({ hour, tempF, rh, pressureHpa: p, windMph: Number(h.wind_speed_10m[i]), windFromDeg: Number(h.wind_direction_10m[i]),
    gustMph, gustMaxMph: gusts.length ? Math.max(...gusts) : null, dirSpread, window: win, code, desc: WX_DESC(code), airDensity: rho * 0.0624280, elevationM: (d as { elevation?: number }).elevation ?? null, park: parkK });
  await kvPut(env, key, body, recent ? { expirationTtl: 3 * 86400 } : {});        // recent hours get refreshed once the archive has them
  return new Response(body, { headers: JSON_HEADERS });
}

/**
 * Video and base-runner facts for up to 15 pitches at once (the pitch finder's "has video" and runner filters):
 *   GET /api/awre/meta?ids=uid1,uid2,…  ->  { uid: { video, cf, on1, on2, on3, outs } | null }
 * null = AWRE has no record of the pitch. Reuses the per-pitch lookup (and its KV cache); the small summary is kept
 * 30 days when there is video, 1 day when there isn't (AWRE sometimes syncs clips later).
 */
async function awreMeta(env: Env, request: Request): Promise<Response> {
  const ids = (new URL(request.url).searchParams.get("ids") ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 15);
  const out: Record<string, unknown> = {};
  await Promise.all(ids.map(async (uid) => {
    const key = `awre:meta:${uid}`;
    const hit = await kvGet(env, key, "text");
    if (hit) { out[uid] = JSON.parse(hit); return; }
    const r = await awre(env, `/api/awre/pitch/${encodeURIComponent(uid)}`);
    if (r.status === 503) { out[uid] = null; return; }
    let body: { pitch?: Record<string, unknown>; clips?: { perspective?: string }[]; notFound?: boolean } = {};
    try { body = await r.json(); } catch { /* not JSON */ }
    if (!r.ok && !body.pitch) { if (body.notFound) await kvPut(env, key, "null", { expirationTtl: 86400 }); out[uid] = null; return; }
    const p = body.pitch ?? {}, clips = body.clips ?? [];
    const meta = { video: clips.length > 0, cf: clips.some((c) => /center ?field/i.test(c.perspective ?? "")),
      on1: p.man_on_first === true, on2: p.man_on_second === true, on3: p.man_on_third === true, outs: typeof p.outs_before === "number" ? p.outs_before : null };
    await kvPut(env, key, JSON.stringify(meta), { expirationTtl: meta.video ? 30 * 86400 : 86400 });
    out[uid] = meta;
  }));
  return json(out);
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, max-age=300" };
/** Cache write that never breaks a request: past the KV free tier's daily write limit, puts throw; skip caching instead. */
/** Cache read that never breaks a request: past the KV daily read limit, gets throw; treat it as a cache miss instead. */
async function kvGet(env: Env, key: string, type: "text"): Promise<string | null> {
  try { return await env.DATA.get(key, type); } catch { return null; }
}
async function kvPut(env: Env, key: string, value: string, opts?: KVNamespacePutOptions) {
  try { await env.DATA.put(key, value, opts); } catch { /* over the daily write limit: serve without caching */ }
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });

async function sample(env: Env, request: Request) {
  const url = new URL(request.url);
  url.pathname = "/data/pitchers.json";
  const res = await env.ASSETS.fetch(new Request(url.toString(), request));
  if (!res.ok) return null;
  return res.json() as Promise<{ generated: string; dataThrough: string; sample: boolean; pitchers: { id: string; name: string; throws: string; season: string; pitches: unknown[] }[] }>;
}

/**
 * Video pass-through: the browser can't fetch AWRE's video server directly (no CORS),
 * so playlists and segments come through here. Playlists are rewritten so every
 * segment URL also points back here. Only awresports.com hosts are allowed.
 *   GET /api/awre/stream?u=<encoded AWRE video URL>
 */
async function stream(env: Env, request: Request): Promise<Response> {
  const self = new URL(request.url);
  const raw = self.searchParams.get("u");
  if (!raw) return json({ error: "Missing u." }, 400);
  let target: URL;
  try { target = new URL(raw); } catch { return json({ error: "Bad url." }, 400); }
  // Playlists come from AWRE; the video pieces live in AWRE's S3 bucket.
  const awreHost = /(^|\.)awresports\.com$/.test(target.hostname);
  const s3Host = /^awresports-[a-z0-9-]+\.s3[.a-z0-9-]*\.amazonaws\.com$/.test(target.hostname);
  if (!awreHost && !s3Host) return json({ error: "Host not allowed." }, 403);

  const headers: Record<string, string> = {};
  if (awreHost && env.AWRE_API_KEY) headers.Authorization = `Api-Key ${env.AWRE_API_KEY}`;
  const range = request.headers.get("range");
  if (range) headers.Range = range;
  const up = await fetch(target.toString(), { headers, cf: { cacheTtl: 300, cacheEverything: true } });
  const ct = up.headers.get("content-type") ?? "";
  const isPlaylist = /mpegurl|m3u8/i.test(ct) || /\.m3u8(\?|$)/.test(target.pathname + target.search);
  const cors = { "access-control-allow-origin": "*", "cache-control": "private, max-age=300" };

  if (!isPlaylist) {
    const h = new Headers(cors);
    for (const k of ["content-type", "content-length", "content-range", "accept-ranges"]) { const v = up.headers.get(k); if (v) h.set(k, v); }
    return new Response(up.body, { status: up.status, headers: h });
  }
  const text = await up.text();
  const proxied = (u: string) => `${self.origin}/api/awre/stream?u=${encodeURIComponent(new URL(u, target).toString())}`;
  const out = text.split("\n").map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith("#")) return t.replace(/URI="([^"]+)"/g, (_m, u: string) => `URI="${proxied(u)}"`);
    return proxied(t);
  }).join("\n");
  return new Response(out, { status: up.status, headers: { ...cors, "content-type": "application/vnd.apple.mpegurl" } });
}

/**
 * Change pins for the Trends tab ("new grip", "mechanics change", "ailment"…), one R2 object per pitcher
 * (pins/<pitcherId>.json, plain JSON). R2 rather than KV: strongly consistent and no 1,000-writes/day cap.
 * GET ?pitcher=  → { pins }  ·  POST { pitcher, pin }  → adds or replaces by id  ·  DELETE ?pitcher=&id=
 */
interface Pin { id: string; date: string; kind: string; note?: string; pitch?: string; added: string }
const PIN_KINDS = new Set(["grip", "mechanics", "health", "other"]);
async function pins(env: Env, request: Request): Promise<Response> {
  if (!env.BUCKET) return json({ error: "No storage bound." }, 500);
  const url = new URL(request.url);
  const read = async (pid: string): Promise<Pin[]> => {
    const o = await env.BUCKET!.get(`pins/${pid}.json`);
    return o ? ((await o.json()) as { pins: Pin[] }).pins ?? [] : [];
  };
  const write = (pid: string, list: Pin[]) =>
    env.BUCKET!.put(`pins/${pid}.json`, JSON.stringify({ pins: list }), { httpMetadata: { contentType: "application/json" } });
  const okId = (v: unknown): v is string => typeof v === "string" && /^[\w.-]{1,80}$/.test(v);
  if (request.method === "GET") {
    const pid = url.searchParams.get("pitcher");
    if (!okId(pid)) return json({ error: "Bad pitcher." }, 400);
    return new Response(JSON.stringify({ pins: await read(pid) }), { headers: { ...JSON_HEADERS, "cache-control": "no-store" } });
  }
  if (request.method === "POST") {
    const b = (await request.json().catch(() => null)) as { pitcher?: unknown; pin?: Partial<Pin> } | null;
    const pid = b?.pitcher, p = b?.pin;
    if (!okId(pid) || !p || !/^\d{4}-\d{2}-\d{2}$/.test(String(p.date)) || !PIN_KINDS.has(String(p.kind))) return json({ error: "Bad pin." }, 400);
    const pin: Pin = {
      id: okId(p.id) ? p.id : crypto.randomUUID(), date: String(p.date), kind: String(p.kind),
      note: typeof p.note === "string" ? p.note.slice(0, 200) : undefined, pitch: typeof p.pitch === "string" ? p.pitch.slice(0, 40) : undefined,
      added: new Date().toISOString(),
    };
    const list = (await read(pid)).filter((x) => x.id !== pin.id).concat(pin).sort((x, y) => x.date.localeCompare(y.date));
    await write(pid, list.slice(-200));
    return json({ pins: list });
  }
  if (request.method === "DELETE") {
    const pid = url.searchParams.get("pitcher"), id = url.searchParams.get("id");
    if (!okId(pid) || !okId(id)) return json({ error: "Bad request." }, 400);
    const list = (await read(pid)).filter((x) => x.id !== id);
    await write(pid, list);
    return json({ pins: list });
  }
  return json({ error: "Method not allowed." }, 405);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);

    // Data objects are stored gzipped; hand the bytes through with the encoding declared so the
    // browser inflates them (encodeBody "manual" stops the edge from gzipping twice).
    // no-cache + ETag: the browser checks every load (a cheap 304 when nothing changed), so a sync shows up right away.
    const fromR2 = async (key: string) => {
      const obj = await env.BUCKET?.get(key, { onlyIf: request.headers });
      if (!obj) return null;
      const base = { "cache-control": "no-cache", etag: obj.httpEtag };
      if (!("body" in obj)) return new Response(null, { status: 304, headers: base });
      return new Response((obj as R2ObjectBody).body, { headers: { ...JSON_HEADERS, ...base, "content-encoding": "gzip" }, encodeBody: "manual" });
    };

    if (pathname === "/data/index.json") {
      const r2 = await fromR2("index.json.gz");
      if (r2) return r2;
      const kv = await kvGet(env, "index", "text");
      if (kv) return new Response(kv, { headers: JSON_HEADERS });
      const s = await sample(env, request);
      if (!s) return json({ error: "No data loaded." }, 404);
      return json({ generated: s.generated, dataThrough: s.dataThrough, sample: true,
        pitchers: s.pitchers.map((p) => ({ id: p.id, name: p.name, throws: p.throws, season: p.season, n: p.pitches.length })) });
    }

    // Pose model files (copied from Hugging Face into R2 by the "models" workflow), served from our own address.
    if (pathname.startsWith("/models/")) {
      const key = decodeURIComponent(pathname.slice(1));
      if (key.includes("..")) return json({ error: "Bad path." }, 400);
      const obj = await env.BUCKET?.get(key);
      if (!obj) return json({ error: "No such model file." }, 404);
      return new Response(obj.body, { headers: {
        "content-type": key.endsWith(".json") ? "application/json" : "application/octet-stream",
        "content-length": String(obj.size), "cache-control": "public, max-age=31536000, immutable", etag: obj.httpEtag,
      } });
    }

    if (pathname === "/data/calls.json") {
      const r2 = await fromR2("calls.json.gz");
      return r2 ?? json({ calls: {} });
    }

    if (pathname === "/data/parks_climate.json") {
      const r2 = await fromR2("parks_climate.json.gz");
      return r2 ?? json({ parks: {} });
    }

    if (pathname === "/data/pens/index.json") {
      const r2 = await fromR2("pens/index.json.gz");
      return r2 ?? json({ pitchers: {} });
    }
    const penM = pathname.match(/^\/data\/pens\/([\w.-]{1,80})\.json$/);
    if (penM) {
      const r2 = await fromR2(`pens/${penM[1]}.json.gz`);
      return r2 ?? json({ sessions: [], pitches: [] });
    }

    const rosM = pathname.match(/^\/data\/rosters\/([A-Za-z0-9_]{1,40})\.json$/);
    if (rosM) {
      const r2 = await fromR2(`rosters/${rosM[1]}.json.gz`);
      return r2 ?? json({ team: rosM[1], players: [] }, 404);
    }
    if (pathname === "/data/cv/pitches.json") {
      const r2 = await fromR2("cv/pitches.json.gz");
      return r2 ?? json({ rows: [] }, 404);
    }
    if (pathname === "/data/hitters/index.json") {
      const r2 = await fromR2("hitters/index.json.gz");
      return r2 ?? json({ teams: {} });
    }
    const hitM = pathname.match(/^\/data\/hitters\/([A-Za-z0-9_]{1,40})\.json$/);
    if (hitM) {
      const r2 = await fromR2(`hitters/${hitM[1]}.json.gz`);
      return r2 ?? json({ team: hitM[1], rows: [] }, 404);
    }

    if (pathname === "/data/count_norms.json") {
      const r2 = await fromR2("count_norms.json.gz");
      return r2 ?? json({ error: "No D1 count averages built yet." }, 404);
    }

    const chkM = pathname.match(/^\/data\/checks\/([a-z_]{1,40})\.json$/);
    if (chkM) {
      const r2 = await fromR2(`checks/${chkM[1]}.json.gz`);
      return r2 ?? json({ error: "Not run yet." }, 404);
    }

    if (pathname === "/data/awre_state.json") {
      const r2 = await fromR2("awre_state.json.gz");
      return r2 ?? json({ error: "No runner data built yet." }, 404);
    }

    if (pathname === "/data/pace_ref.json") {
      const r2 = await fromR2("pace_ref.json.gz");
      return r2 ?? json({ error: "No D1 pace reference built yet." }, 404);
    }

    if (pathname === "/data/reference.json") {
      const r2 = await fromR2("reference.json.gz");
      return r2 ?? json({ error: "No reference built yet." }, 404);
    }

    const m = pathname.match(/^\/data\/pitcher\/([^/]+)\.json$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const r2 = await fromR2(`pitchers/${id}.json.gz`);
      if (r2) return r2;
      const kv = await kvGet(env, `pitcher:${id}`, "text");
      if (kv) return new Response(kv, { headers: JSON_HEADERS });
      const s = await sample(env, request);
      const p = s?.pitchers.find((x) => x.id === id);
      return p ? json(p) : json({ error: `No pitcher ${id}.` }, 404);
    }

    if (pathname === "/api/pins") return pins(env, request);
    if (pathname === "/api/weather") return weather(env, request);
    if (pathname === "/api/awre/stream") return stream(env, request);
    if (pathname === "/api/awre/meta") return awreMeta(env, request);
    if (pathname.startsWith("/api/awre/")) return awre(env, pathname);
    if (pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
