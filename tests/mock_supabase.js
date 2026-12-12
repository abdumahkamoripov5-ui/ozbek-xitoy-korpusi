"use strict";
/** In-memory mock of the Supabase Auth + PostgREST surface used by lib/.
 *  Simulates the parts of RLS the API relies on: anon sees approved pairs
 *  only, a user sees approved + their own, service_role sees everything.
 *  NOT a substitute for testing against a real Supabase project
 *  (docs/DEPLOYMENT.md has the manual RLS checklist). */
const http = require("node:http");
const { normalizeZh, normalizeUz, normalizePinyin } = require("../lib/validate");

const ANON = "anon-test-key-0123456789";
const SERVICE = "service-test-key-0123456789";

const USERS = {
  "user-token":  { id: "user-1",  email: "user@example.uz" },
  "admin-token": { id: "admin-1", email: "admin@example.uz" },
};

function seed() {
  const profiles = [
    { id: "user-1", name: "Oddiy User", email: "user@example.uz", occupation: "Talaba", role: "user", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
    { id: "admin-1", name: "Admin", email: "admin@example.uz", occupation: null, role: "admin", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  ];
  const pairs = [];
  let id = 0;
  const add = (p) => {
    id += 1;
    pairs.push({
      id, zh_seg: "", pinyin: "", hsk: 1, domain: "kundalik", source: "test",
      license: "CC BY 4.0", status: "approved", reject_reason: null,
      submitted_by: null, reviewed_by: null, reviewed_at: null,
      audio_url: null, target_word: null,
      created_at: `2026-01-0${id}T00:00:00Z`, updated_at: "2026-01-01T00:00:00Z",
      ...p,
    });
  };
  add({ zh: "我是学生。", zh_seg: "我 是 学生", uz: "Men talabaman.", pinyin: "wǒ shì xuésheng.", hsk: 1, domain: "talim", target_word: "学生" });
  add({ zh: "她是老师。", zh_seg: "她 是 老师", uz: "U o‘qituvchi.", pinyin: "tā shì lǎoshī.", hsk: 1, domain: "talim", target_word: "老师" });
  // pinyin is syllable-spaced exactly like production rows ("xué xí"), not word-joined
  add({ zh: "我喜欢学习汉语。", zh_seg: "我 喜欢 学习 汉语", uz: "Menga xitoy tilini o‘rganish yoqadi.", pinyin: "wǒ xǐ huan xué xí hàn yǔ.", hsk: 2, domain: "talim", audio_url: "audio/uzhz-000003.mp3", target_word: "学习" });
  add({ zh: "今天天气很好。", zh_seg: "今天 天气 很 好", uz: "Bugun havo juda yaxshi.", pinyin: "jīntiān tiānqì hěn hǎo.", hsk: 2, domain: "tabiat_obhavo", target_word: "天气" });
  add({ zh: "他每天去学校。", zh_seg: "他 每天 去 学校", uz: "U har kuni maktabga boradi.", pinyin: "tā měitiān qù xuéxiào.", hsk: 3, domain: "talim", target_word: "学校" });
  add({ zh: "我的朋友来了。", zh_seg: "我 的 朋友 来 了", uz: "Do‘stim keldi.", pinyin: "wǒ de péngyou lái le.", hsk: 2, domain: "oila_shaxsiy", status: "pending", submitted_by: "user-1" });
  add({ zh: "这本书很有意思。", zh_seg: "这 本 书 很 有 意思", uz: "Bu kitob juda qiziqarli.", pinyin: "zhè běn shū hěn yǒu yìsi.", hsk: 3, domain: "talim", status: "pending", submitted_by: "user-1" });
  for (const p of pairs) {
    p.zh_norm = normalizeZh(p.zh);
    p.uz_norm = normalizeUz(p.uz);
    p.pinyin_norm = normalizePinyin(p.pinyin);
  }
  return { profiles, pairs, audit_logs: [], favorites: [], collections: [], reports: [] };
}

let db = seed();
let nextId = 100;

function ilike(value, pattern) {
  const re = new RegExp("^" + pattern.split("%").map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i");
  return re.test(String(value ?? ""));
}

function matchCond(row, col, op, val) {
  const v = row[col];
  if (op === "eq") return String(v ?? "") === val;
  if (op === "neq") return String(v ?? "") !== val;
  if (op === "ilike") return ilike(v, val.replace(/\*/g, "%"));
  if (op === "in") {
    const inner = val.startsWith("(") && val.endsWith(")") ? val.slice(1, -1) : val;
    return inner.split(",").map(s => s.trim()).includes(String(v ?? ""));
  }
  if (op === "not" && val === "is.null") return v !== null && v !== undefined;
  if (op === "is" && val === "null") return v === null || v === undefined;
  return true;
}

function applyQuery(rows, params) {
  let out = rows.slice();
  for (const [key, val] of params.entries()) {
    if (["select", "limit", "offset", "order", "or"].includes(key)) continue;
    const dot = val.indexOf(".");
    const op = val.slice(0, dot), rest = val.slice(dot + 1);
    out = out.filter(r => matchCond(r, key, op, rest));
  }
  // Repeated or= params are AND-ed (one group per keyword); within a group, OR.
  for (const orVal of params.getAll("or")) {
    if (!orVal) continue;
    const inner = orVal.startsWith("(") ? orVal.slice(1, -1) : orVal;
    const conds = inner.split(",").map(c => {
      const first = c.indexOf("."), second = c.indexOf(".", first + 1);
      return [c.slice(0, first), c.slice(first + 1, second), c.slice(second + 1)];
    });
    out = out.filter(r => conds.some(([col, op, rest]) => matchCond(r, col, op, rest)));
  }
  const order = params.get("order");
  if (order) {
    const keys = order.split(",").map(s => {
      const [col, dir] = s.split(".");
      return { col, desc: dir === "desc" };
    }).reverse();
    for (const { col, desc } of keys) {
      out.sort((a, b) => {
        const c = String(a[col] ?? "").localeCompare(String(b[col] ?? ""));
        return desc ? -c : c;
      });
    }
  }
  const total = out.length;
  const offset = parseInt(params.get("offset") || "0", 10);
  const limit = params.get("limit") !== null ? parseInt(params.get("limit"), 10) : null;
  if (limit !== null) out = out.slice(offset, offset + limit);
  const select = params.get("select");
  if (select && select !== "*") {
    const cols = select.split(",");
    out = out.map(r => Object.fromEntries(cols.filter(c => c in r).map(c => [c, r[c]])));
  }
  return { rows: out, total };
}

function visiblePairs(authHeader) {
  if (authHeader === `Bearer ${SERVICE}`) return db.pairs;
  const token = (authHeader || "").replace(/^Bearer\s+/i, "");
  const user = USERS[token];
  if (!user) return db.pairs.filter(p => p.status === "approved");
  return db.pairs.filter(p => p.status === "approved" || p.submitted_by === user.id || user.id === "admin-1");
}

function send(res, status, obj, extra = {}) {
  const body = obj === undefined ? "" : JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json", ...extra });
  res.end(body);
}

function bodyOf(req) {
  return new Promise(resolve => {
    let s = "";
    req.on("data", c => { s += c; });
    req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } });
  });
}

async function handle(req, res) {
  const url = new URL(req.url, "http://mock");
  const auth = req.headers.authorization || "";
  const token = auth.replace(/^Bearer\s+/i, "");

  if (url.pathname === "/auth/v1/user" && req.method === "GET") {
    const u = USERS[token];
    return u ? send(res, 200, { id: u.id, email: u.email }) : send(res, 401, { msg: "invalid" });
  }
  if (url.pathname === "/auth/v1/user" && req.method === "PUT") {
    return USERS[token] ? send(res, 200, { id: USERS[token].id }) : send(res, 401, { msg: "invalid" });
  }
  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const b = await bodyOf(req);
    const u = Object.values(USERS).find(x => x.email === b.email);
    if (u && b.password === "secret123") {
      const t = Object.keys(USERS).find(k => USERS[k].id === u.id);
      return send(res, 200, { access_token: t, refresh_token: "r", expires_at: 9999999999, user: { id: u.id, email: u.email } });
    }
    return send(res, 400, { msg: "Invalid login credentials" });
  }
  if (url.pathname === "/auth/v1/signup" && req.method === "POST") {
    const b = await bodyOf(req);
    if (Object.values(USERS).some(x => x.email === b.email)) return send(res, 400, { msg: "User already registered" });
    return send(res, 200, { id: "new-1", email: b.email });
  }
  if (url.pathname === "/auth/v1/logout") return send(res, 204);
  if (url.pathname === "/auth/v1/recover") { await bodyOf(req); return send(res, 200, {}); }

  if (url.pathname === "/rest/v1/rpc/stats_overview" && req.method === "POST") {
    await bodyOf(req);
    const ap = db.pairs.filter(p => p.status === "approved");
    return send(res, 200, {
      total_approved: ap.length,
      total_pending: db.pairs.filter(p => p.status === "pending").length,
      total_rejected: db.pairs.filter(p => p.status === "rejected").length,
      checked: ap.filter(p => p.reviewed_by).length,
      with_audio: ap.filter(p => p.audio_url).length,
      users: db.profiles.length,
      by_hsk: { "HSK 1": ap.filter(p => p.hsk === 1).length },
      by_domain: { talim: ap.filter(p => p.domain === "talim").length },
    });
  }

  const m = /^\/rest\/v1\/(pairs|profiles|audit_logs|favorites|collections|reports)$/.exec(url.pathname);
  if (!m) return send(res, 404, { message: "mock: not found " + url.pathname });
  const table = m[1];

  if (req.method === "GET") {
    const base = table === "pairs" ? visiblePairs(auth)
      : auth === `Bearer ${SERVICE}` ? db[table]
      : table === "profiles" ? db.profiles.filter(p => USERS[token] && (p.id === USERS[token].id || USERS[token].id === "admin-1"))
      : db[table];
    const { rows, total } = applyQuery(base, url.searchParams);
    return send(res, 200, rows, { "content-range": `0-${Math.max(0, rows.length - 1)}/${total}` });
  }
  if (req.method === "POST") {
    const b = await bodyOf(req);
    const list = Array.isArray(b) ? b : [b];
    if (table === "pairs") {
      for (const row of list) {
        const norm = normalizeZh(row.zh);
        if (db.pairs.some(p => p.zh_norm === norm && ["pending", "approved"].includes(p.status))) {
          return send(res, 409, { code: "23505", message: "duplicate zh_norm" });
        }
        row.zh_norm = norm;
        row.uz_norm = normalizeUz(row.uz);
        row.pinyin_norm = normalizePinyin(row.pinyin || "");
        row.id = ++nextId;
        row.created_at = new Date().toISOString();
        row.updated_at = row.created_at;
        db.pairs.push(row);
      }
    } else if (table === "favorites") {
      // upsert-ignore-duplicates on (user_id, pair_id)
      for (const row of list) {
        const existing = db.favorites.find(f => f.user_id === row.user_id && f.pair_id === row.pair_id);
        if (!existing) {
          row.id = ++nextId;
          row.created_at = new Date().toISOString();
          db.favorites.push(row);
        }
      }
      const out = list.map(row => db.favorites.find(f => f.user_id === row.user_id && f.pair_id === row.pair_id));
      return String(req.headers.prefer || "").includes("return=representation") ? send(res, 201, out) : send(res, 201);
    } else if (table === "collections") {
      for (const row of list) {
        if (db.collections.some(c => c.user_id === row.user_id && c.name === row.name)) {
          return send(res, 409, { code: "23505", message: "duplicate collection name" });
        }
        row.id = ++nextId;
        row.created_at = new Date().toISOString();
        db.collections.push(row);
      }
    } else {
      for (const row of list) {
        row.id = ++nextId;
        row.created_at = row.created_at || new Date().toISOString();
        if (table === "reports") row.status = row.status || "open"; // DB default
        db[table].push(row);
      }
    }
    return String(req.headers.prefer || "").includes("return=representation")
      ? send(res, 201, list) : send(res, 201);
  }
  if (req.method === "PATCH") {
    const b = await bodyOf(req);
    const params = new URLSearchParams(url.searchParams);
    params.delete("select");
    const matched = applyQuery(db[table], params).rows;
    const ids = new Set(matched.map(r => r.id));
    for (const r of db[table]) {
      if (ids.has(r.id)) {
        Object.assign(r, b);
        if (table === "pairs") {
          r.zh_norm = normalizeZh(r.zh);
          r.uz_norm = normalizeUz(r.uz);
          r.pinyin_norm = normalizePinyin(r.pinyin || "");
        }
      }
    }
    return send(res, 200, matched.map(r => ({ ...r })));
  }
  if (req.method === "DELETE") {
    const params = new URLSearchParams(url.searchParams);
    params.delete("select");
    const matched = applyQuery(db[table], params).rows;
    const ids = new Set(matched.map(r => r.id));
    db[table] = db[table].filter(r => !ids.has(r.id));
    return send(res, 200, matched.map(r => ({ ...r })));
  }
  return send(res, 405, { message: "mock method" });
}

function start() {
  db = seed();
  const server = http.createServer((req, res) => {
    handle(req, res).catch(e => send(res, 500, { message: String(e && e.message) }));
  });
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => {
    resolve({ server, url: `http://127.0.0.1:${server.address().port}`, reset: () => { db = seed(); } });
  }));
}

module.exports = { start, ANON, SERVICE, USERS };
