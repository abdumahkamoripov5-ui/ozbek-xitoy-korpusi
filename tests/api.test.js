"use strict";
/** API tests against an in-memory Supabase mock (tests/mock_supabase.js).
 *  Run: npm test   (node --test tests/)
 *  These tests never touch a real Supabase project. RLS behaviour against
 *  real Postgres must additionally be verified with the manual checklist
 *  in docs/DEPLOYMENT.md. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const mock = require("./mock_supabase");

let supa;
before(async () => {
  supa = await mock.start();
  process.env.SUPABASE_URL = supa.url;
  process.env.SUPABASE_ANON_KEY = mock.ANON;
  process.env.SUPABASE_SERVICE_ROLE_KEY = mock.SERVICE;
});
after(() => supa.server.close());

async function call(handler, { method = "GET", query = {}, body, token, url } = {}) {
  const req = {
    method,
    url: url || "/",
    query,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
    socket: { remoteAddress: "203.0.113.7" },
  };
  const res = {
    headers: {}, statusCode: 0, body: "",
    setHeader(k, v) { this.headers[k] = v; },
    end(b) { this.body = b || ""; },
  };
  await handler(req, res);
  let json = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { /* empty */ }
  return { status: res.statusCode, json, headers: res.headers };
}

const health = require("../lib/handlers/health");
const pairs = require("../lib/handlers/pairs");
const pairById = require("../lib/handlers/pairById");
const mine = require("../lib/handlers/contributions");
const stats = require("../lib/handlers/stats");
const adminPending = require("../lib/handlers/adminPending");
const adminStats = require("../lib/handlers/adminStats");
const adminUsers = require("../lib/handlers/adminUsers");
const approve = require("../lib/handlers/adminApprove");
const reject = require("../lib/handlers/adminReject");
const me = require("../lib/handlers/authMe");
const profile = require("../lib/handlers/authProfile");
const password = require("../lib/handlers/authPassword");
const register = require("../lib/handlers/authRegister");
const login = require("../lib/handlers/authLogin");
const logout = require("../lib/handlers/authLogout");

test("health reports production mode + supabase configured", async () => {
  const r = await call(health);
  assert.equal(r.status, 200);
  assert.equal(r.json.mode, "production");
  assert.equal(r.json.supabase_configured, true);
});

test("public search: anon sees approved only, zh query works", async () => {
  const r = await call(pairs, { query: { q: "学生" } });
  assert.equal(r.status, 200);
  assert.equal(r.json.pagination.total, 1);
  assert.equal(r.json.data[0].zh, "我是学生。");
});

test("search pagination + filters", async () => {
  const r = await call(pairs, { query: { limit: 2, page: 2 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.pagination.total, 5);
  assert.equal(r.json.pagination.total_pages, 3);
  assert.equal(r.json.data.length, 2);
  const bad = await call(pairs, { query: { hsk: 9 } });
  assert.equal(bad.status, 400);
  const checked = await call(pairs, { query: { checked: "1" } });
  assert.equal(checked.json.pagination.total, 0); // seeded approved rows are unchecked imports
});

test("GET /api/pairs/:id — pending hidden from anon, visible to owner", async () => {
  const anon = await call(pairById, { query: { id: 6 } }); // pending, owned by user-1
  assert.equal(anon.status, 404);
  const owner = await call(pairById, { query: { id: 6 }, token: "user-token" });
  assert.equal(owner.status, 200);
  assert.equal(owner.json.pair.status, "pending");
  const bad = await call(pairById, { query: { id: "abc" } });
  assert.equal(bad.status, 400);
});

test("POST /api/pairs requires auth and validates input", async () => {
  const valid = { zh: "我喜欢游泳。", uz: "Menga suzish yoqadi.", domain: "kundalik", source: "test" };
  assert.equal((await call(pairs, { method: "POST", body: valid })).status, 401);
  assert.equal((await call(pairs, { method: "POST", token: "user-token", body: { ...valid, zh: "hello" } })).status, 400);
  assert.equal((await call(pairs, { method: "POST", token: "user-token", body: { ...valid, domain: "hack" } })).status, 400);
  assert.equal((await call(pairs, { method: "POST", token: "user-token", body: { ...valid, uz: "  " } })).status, 400);
  assert.equal((await call(pairs, { method: "POST", token: "user-token", body: { ...valid, zh: "<script>x</script>游泳" } })).status, 400);
});

test("POST /api/pairs rejects normalized duplicates (409)", async () => {
  // Seed has 我是学生。 — same text without trailing punctuation is a duplicate.
  const r = await call(pairs, {
    method: "POST", token: "user-token",
    body: { zh: "我是学生", uz: "Men talabaman.", domain: "talim", source: "test" },
  });
  assert.equal(r.status, 409);
});

let createdId;
test("POST /api/pairs creates pending row owned by the JWT user (body spoof ignored)", async () => {
  const r = await call(pairs, {
    method: "POST", token: "user-token",
    body: {
      zh: "我喜欢游泳。", uz: "Menga suzish yoqadi.", domain: "kundalik",
      source: "test", submitted_by: "admin-1", status: "approved",
    },
  });
  assert.equal(r.status, 202);
  assert.equal(r.json.status, "pending");
  assert.equal(r.json.pair.submitted_by, "user-1");
  assert.equal(r.json.pair.status, "pending");
  assert.ok(r.json.pair.zh_seg.includes("游泳") || r.json.pair.zh_seg.length > 0);
  createdId = r.json.pair.id;
});

test("GET /api/my/contributions returns only caller's rows", async () => {
  assert.equal((await call(mine)).status, 401);
  const r = await call(mine, { token: "user-token" });
  assert.equal(r.status, 200);
  assert.ok(r.json.contributions.length >= 3);
  assert.ok(r.json.contributions.every(c => c.submitted_by === "user-1"));
});

test("admin endpoints reject anon (401) and non-admin (403)", async () => {
  assert.equal((await call(adminPending)).status, 401);
  assert.equal((await call(adminPending, { token: "user-token" })).status, 403);
  assert.equal((await call(adminUsers, { token: "user-token" })).status, 403);
  assert.equal((await call(approve, { method: "POST", query: { id: createdId }, body: {}, token: "user-token" })).status, 403);
  const ok = await call(adminPending, { token: "admin-token" });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.pending.length >= 3);
});

test("admin approve sets reviewed_by/at; second approve is 409", async () => {
  const r = await call(approve, { method: "POST", query: { id: createdId }, body: {}, token: "admin-token" });
  assert.equal(r.status, 200);
  assert.equal(r.json.pair.status, "approved");
  assert.equal(r.json.pair.reviewed_by, "admin-1");
  assert.ok(r.json.pair.reviewed_at);
  assert.equal(r.json.pair.checked, true);
  const again = await call(approve, { method: "POST", query: { id: createdId }, body: {}, token: "admin-token" });
  assert.equal(again.status, 409);
});

test("admin reject requires a reason", async () => {
  const noReason = await call(reject, { method: "POST", query: { id: 7 }, body: {}, token: "admin-token" });
  assert.equal(noReason.status, 400);
  const r = await call(reject, {
    method: "POST", query: { id: 7 }, body: { reject_reason: "Tarjima noto‘g‘ri" }, token: "admin-token",
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.pair.status, "rejected");
  assert.equal(r.json.pair.reject_reason, "Tarjima noto‘g‘ri");
});

test("admin users + stats are server-checked", async () => {
  const users = await call(adminUsers, { token: "admin-token" });
  assert.equal(users.status, 200);
  assert.equal(users.json.users.length, 2);
  const stats = await call(adminStats, { token: "admin-token" });
  assert.equal(stats.status, 200);
  assert.equal(stats.json.stats.users, 2);
  assert.equal(stats.json.stats.admins, 1);
});

test("public stats come from one source (RPC mock)", async () => {
  const r = await call(stats);
  assert.equal(r.status, 200);
  assert.ok(r.json.stats.total_approved >= 5);
  assert.ok("by_hsk" in r.json.stats && "by_domain" in r.json.stats);
});

test("auth: me, profile allow-list, password length", async () => {
  assert.equal((await call(me)).status, 401);
  const meR = await call(me, { token: "user-token" });
  assert.equal(meR.status, 200);
  assert.equal(meR.json.profile.role, "user");

  const escalate = await call(profile, { method: "PATCH", token: "user-token", body: { role: "admin" } });
  assert.equal(escalate.status, 400);
  const upd = await call(profile, { method: "PATCH", token: "user-token", body: { name: "Yangi Ism" } });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.profile.name, "Yangi Ism");

  assert.equal((await call(password, { method: "POST", token: "user-token", body: { password: "short" } })).status, 400);
});

test("auth: register / login / logout contract", async () => {
  const reg = await call(register, {
    method: "POST",
    body: { name: "Yangi", email: "new@example.uz", password: "secret123" },
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.json.needs_email_confirmation, true);

  const badLogin = await call(login, { method: "POST", body: { email: "user@example.uz", password: "wrong" } });
  assert.equal(badLogin.status, 401);
  assert.match(badLogin.json.error, /noto‘g‘ri/);

  const goodLogin = await call(login, { method: "POST", body: { email: "user@example.uz", password: "secret123" } });
  assert.equal(goodLogin.status, 200);
  assert.equal(goodLogin.json.session.access_token, "user-token");
  assert.equal(goodLogin.json.profile.id, "user-1");

  assert.equal((await call(logout, { method: "POST", token: "user-token" })).status, 200);
});

test("catch-all dispatcher routes by path (single-function deploy)", async () => {
  const dispatch = require("../api/[...route]");
  const h = await call(dispatch, { url: "/api/health" });
  assert.equal(h.status, 200);
  assert.equal(h.json.mode, "production");

  const one = await call(dispatch, { url: "/api/pairs/1" });
  assert.equal(one.status, 200);
  assert.equal(one.json.pair.id, 1);

  const mineR = await call(dispatch, { url: "/api/my/contributions", token: "user-token" });
  assert.equal(mineR.status, 200);

  const appr = await call(dispatch, {
    method: "POST", url: "/api/admin/pairs/6/approve", body: {}, token: "admin-token",
  });
  assert.equal(appr.status, 200);
  assert.equal(appr.json.pair.status, "approved");
  assert.equal(appr.json.pair.reviewed_by, "admin-1");

  const nf = await call(dispatch, { url: "/api/does-not-exist" });
  assert.equal(nf.status, 404);
});
