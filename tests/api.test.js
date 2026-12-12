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
  return { status: res.statusCode, json, headers: res.headers, raw: res.body };
}

const health = require("../lib/handlers/health");
const pairs = require("../lib/handlers/pairs");
const pairById = require("../lib/handlers/pairById");
const mine = require("../lib/handlers/contributions");
const stats = require("../lib/handlers/stats");
const wordPage = require("../lib/handlers/wordPage");
const sitemap = require("../lib/handlers/sitemap");
const adminPending = require("../lib/handlers/adminPending");
const adminStats = require("../lib/handlers/adminStats");
const adminUsers = require("../lib/handlers/adminUsers");
const approve = require("../lib/handlers/adminApprove");
const reject = require("../lib/handlers/adminReject");
const adminEditPair = require("../lib/handlers/adminEditPair");
const adminUserRole = require("../lib/handlers/adminUserRole");
const me = require("../lib/handlers/authMe");
const profile = require("../lib/handlers/authProfile");
const password = require("../lib/handlers/authPassword");
const register = require("../lib/handlers/authRegister");
const login = require("../lib/handlers/authLogin");
const logout = require("../lib/handlers/authLogout");
const favorites = require("../lib/handlers/favorites");
const collections = require("../lib/handlers/collections");
const reports = require("../lib/handlers/reports");
const adminReports = require("../lib/handlers/adminReports");
const adminQuality = require("../lib/handlers/adminQuality");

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

test("admin edit pair: content only, status/submitter spoof ignored, duplicate 409", async () => {
  const body = {
    zh: "我的朋友来了。", uz: "Do‘stim keldi (tahrir).", domain: "talim", source: "test-edit",
    status: "approved", submitted_by: "admin-1", reviewed_by: "admin-1",
  };
  assert.equal((await call(adminEditPair, { method: "PATCH", query: { id: 6 }, body, token: "user-token" })).status, 403);
  const r = await call(adminEditPair, { method: "PATCH", query: { id: 6 }, body, token: "admin-token" });
  assert.equal(r.status, 200);
  assert.equal(r.json.pair.uz, "Do‘stim keldi (tahrir).");
  assert.equal(r.json.pair.domain, "talim");
  assert.equal(r.json.pair.status, "pending"); // edit must not approve
  assert.equal(r.json.pair.submitted_by, "user-1"); // spoof ignored
  const dup = await call(adminEditPair, {
    method: "PATCH", query: { id: 6 }, token: "admin-token",
    body: { ...body, zh: "我是学生。" },
  });
  assert.equal(dup.status, 409); // collides with approved id 1
  const missing = await call(adminEditPair, { method: "PATCH", query: { id: 9999 }, body, token: "admin-token" });
  assert.equal(missing.status, 404);
});

test("admin retract approved pair and re-approve it", async () => {
  assert.equal((await call(reject, { method: "POST", query: { id: 1 }, body: {}, token: "admin-token" })).status, 400);
  const retracted = await call(reject, {
    method: "POST", query: { id: 1 }, body: { reject_reason: "Tarjima xatosi topildi" }, token: "admin-token",
  });
  assert.equal(retracted.status, 200);
  assert.equal(retracted.json.pair.status, "rejected");
  const restored = await call(approve, { method: "POST", query: { id: 1 }, body: {}, token: "admin-token" });
  assert.equal(restored.status, 200);
  assert.equal(restored.json.pair.status, "approved");
  assert.equal(restored.json.pair.reviewed_by, "admin-1");
  assert.equal(restored.json.pair.reject_reason, null);
  // imported row keeps its synthesized mp3 even after becoming reviewed
  assert.equal(restored.json.pair.audio, "audio/uzhz-000001.mp3");
  assert.equal((await call(approve, { method: "POST", query: { id: 1 }, body: {}, token: "admin-token" })).status, 409);
});

test("admin user role: promote/demote with self+last-admin guards", async () => {
  assert.equal((await call(adminUserRole, { method: "PATCH", query: { id: "user-1" }, body: { role: "admin" }, token: "user-token" })).status, 403);
  assert.equal((await call(adminUserRole, { method: "PATCH", query: { id: "user-1" }, body: { role: "superadmin" }, token: "admin-token" })).status, 400);
  assert.equal((await call(adminUserRole, { method: "PATCH", query: { id: "no-such-user" }, body: { role: "admin" }, token: "admin-token" })).status, 404);
  assert.equal((await call(adminUserRole, { method: "PATCH", query: { id: "admin-1" }, body: { role: "user" }, token: "admin-token" })).status, 400);
  const promoted = await call(adminUserRole, { method: "PATCH", query: { id: "user-1" }, body: { role: "admin" }, token: "admin-token" });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.json.role, "admin");
  const demoted = await call(adminUserRole, { method: "PATCH", query: { id: "user-1" }, body: { role: "user" }, token: "admin-token" });
  assert.equal(demoted.status, 200);
  assert.equal(demoted.json.role, "user"); // restored for later tests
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

test("audio: imported rows get synthesized mp3 path, user rows stay null", async () => {
  const r = await call(pairs, { query: { limit: 100 } });
  assert.equal(r.status, 200);
  const byId = id => r.json.data.find(row => row.id === id);
  // imported corpus rows: submitted_by/reviewed_by null, no audio_url in DB
  assert.equal(byId(1).audio, "audio/uzhz-000001.mp3");
  assert.equal(byId(2).audio, "audio/uzhz-000002.mp3");
  // explicit audio_url wins over synthesis
  assert.equal(byId(3).audio, "audio/uzhz-000003.mp3");
  // user-submitted rows have no mp3 file -> audio stays null (frontend uses TTS)
  const my = await call(mine, { token: "user-token" });
  assert.equal(my.status, 200);
  assert.ok(my.json.contributions.length >= 1);
  assert.ok(my.json.contributions.every(row => row.audio === null));
  // public stats: playable = audio_url rows + synthesized imported rows (seed: 1 + 4)
  const s = await call(stats);
  assert.equal(s.json.stats.with_audio, 5);
});

test("search: toneless and toned pinyin match syllable-spaced production pinyin", async () => {
  // Production rows store pinyin syllable-by-syllable ("xué xí"); both query forms must hit seed row 3.
  for (const q of ["xuexi", "xuéxí", "xue xi", "hanyu"]) {
    const r = await call(pairs, { query: { q } });
    assert.equal(r.status, 200, q);
    assert.ok(r.json.pagination.total >= 1, `${q} should find rows, got ${r.json.pagination.total}`);
  }
  const exact = await call(pairs, { query: { q: "xuexi" } });
  assert.ok(exact.json.data.some(row => row.id === 3), "xuexi should return seed row 3");
});

test("search: multiple keywords are AND-ed across fields", async () => {
  const both = await call(pairs, { query: { q: "我 学生" } });
  assert.equal(both.status, 200);
  assert.equal(both.json.pagination.total, 1);
  assert.equal(both.json.data[0].id, 1);
  const none = await call(pairs, { query: { q: "学生 老师" } });
  assert.equal(none.json.pagination.total, 0);
});

test("search: whole-word applies to uzbek/pinyin, not only han", async () => {
  const whole = await call(pairs, { query: { q: "talabaman", whole: "1" } });
  assert.equal(whole.json.pagination.total, 1);
  assert.equal(whole.json.data[0].id, 1);
  const partial = await call(pairs, { query: { q: "talaba" } });
  assert.ok(partial.json.pagination.total >= 1);
  const wholePin = await call(pairs, { query: { q: "xuexi", whole: "1" } });
  assert.ok(wholePin.json.data.some(row => row.id === 3), "whole pinyin xuexi should match syllable sequence xue xi");
});

test("search: lesson filter narrows by textbook lesson of target_word", async () => {
  // HSK标准教程1 lesson 3 （你叫什么名字） words include 学生 and 老师 (seed target_words);
  // 天气 (L12) / 学校 (L7) / 学习 rows must not match.
  const r = await call(pairs, { query: { lesson: "1-3" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.map(row => row.zh).sort(), ["我是学生。", "她是老师。"].sort());
  const supp = await call(pairs, { query: { lesson: "1-supp" } });
  assert.equal(supp.status, 200);
  assert.equal(supp.json.pagination.total, 0); // no seed row targets a supplementary word
  const bad = await call(pairs, { query: { lesson: "9-9" } });
  assert.equal(bad.status, 400);
});

test("search: repeated query params are coerced, not a 500", async () => {
  const r = await call(pairs, { query: { q: ["学生", "老师"], limit: "5" } });
  assert.equal(r.status, 200);
  assert.ok(r.json.pagination.total >= 1); // first value wins
  const badPage = await call(pairs, { query: { page: "999999999" } });
  assert.equal(badPage.status, 400);
});

test("validation: non-string fields and null bodies are 400, not coerced/500", async () => {
  const badUz = await call(pairs, {
    method: "POST", token: "user-token",
    body: { zh: "我很好。", uz: { broken: true }, domain: "kundalik", source: "test" },
  });
  assert.equal(badUz.status, 400);
  const badHsk = await call(pairs, {
    method: "POST", token: "user-token",
    body: { zh: "我很好。", uz: "Men yaxshiman.", domain: "kundalik", source: "test", hsk: true },
  });
  assert.equal(badHsk.status, 400);
  const nullBody = await call(profile, { method: "PATCH", token: "user-token", body: null });
  assert.equal(nullBody.status, 400);
});

test("favorites: add (idempotent), list with pair snapshot, delete; anon blocked", async () => {
  const anon = await call(favorites);
  assert.equal(anon.status, 401);
  const add1 = await call(favorites, { method: "POST", token: "user-token", body: { pair_id: 1, collection: "Grammatika" } });
  assert.equal(add1.status, 201);
  const add2 = await call(favorites, { method: "POST", token: "user-token", body: { pair_id: 1, collection: "Grammatika" } });
  assert.equal(add2.status, 201); // upsert-ignore-duplicates
  const list = await call(favorites, { token: "user-token" });
  assert.equal(list.status, 200);
  assert.equal(list.json.favorites.length, 1);
  assert.equal(list.json.favorites[0].pair.zh, "我是学生。");
  const favId = list.json.favorites[0].id;
  const del = await call(favorites, { method: "DELETE", token: "user-token", query: { id: String(favId) } });
  assert.equal(del.status, 200);
  const after = await call(favorites, { token: "user-token" });
  assert.equal(after.json.favorites.length, 0);
});

test("collections: create, duplicate 409, list with counts", async () => {
  const c1 = await call(collections, { method: "POST", token: "user-token", body: { name: "HSK1" } });
  assert.equal(c1.status, 201);
  const dup = await call(collections, { method: "POST", token: "user-token", body: { name: "HSK1" } });
  assert.equal(dup.status, 409);
  const list = await call(collections, { token: "user-token" });
  assert.equal(list.status, 200);
  assert.ok(list.json.collections.some(c => c.name === "HSK1"));
});

test("reports: user files a report, admin lists and resolves it", async () => {
  const anon = await call(reports, { method: "POST", body: { pair_id: 1, reason: "tarjima xato" } });
  assert.equal(anon.status, 401);
  const made = await call(reports, { method: "POST", token: "user-token", body: { pair_id: 1, reason: "tarjima xato" } });
  assert.equal(made.status, 201);
  const reportId = made.json.report.id;
  const mine = await call(adminReports, { token: "admin-token", query: { status: "open" } });
  assert.equal(mine.status, 200);
  assert.ok(mine.json.reports.some(r => r.id === reportId && r.pair && r.pair.zh === "我是学生。"));
  const resolved = await call(adminReports, { method: "PATCH", token: "admin-token", query: { id: String(reportId) }, body: { status: "resolved" } });
  assert.equal(resolved.status, 200);
  assert.equal(resolved.json.report.status, "resolved");
  const asUser = await call(adminReports, { token: "user-token", query: { status: "open" } });
  assert.equal(asUser.status, 403);
});

test("reports: admin applies a suggested correction to the pair", async () => {
  const made = await call(reports, {
    method: "POST", token: "user-token",
    body: { pair_id: 2, reason: "tarjima aniq emas", suggested_uz: "U mening o'qituvchimdir." },
  });
  assert.equal(made.status, 201);
  assert.equal(made.json.suggestion_saved, true);
  const applied = await call(adminReports, {
    method: "PATCH", token: "admin-token", query: { id: String(made.json.report.id) },
    body: { status: "resolved", apply_suggestion: true },
  });
  assert.equal(applied.status, 200);
  const pair = await call(pairById, { query: { id: "2" } });
  assert.equal(pair.status, 200);
  assert.equal(pair.json.pair.uz, "U mening o'qituvchimdir.");
  // Without a suggestion in the report, applying is a 400.
  const noSugg = await call(reports, { method: "POST", token: "user-token", body: { pair_id: 2, reason: "oddiy xabar" } });
  assert.equal(noSugg.status, 201);
  const bad = await call(adminReports, {
    method: "PATCH", token: "admin-token", query: { id: String(noSugg.json.report.id) },
    body: { status: "resolved", apply_suggestion: true },
  });
  assert.equal(bad.status, 400);
  const dismissed = await call(adminReports, {
    method: "PATCH", token: "admin-token", query: { id: String(noSugg.json.report.id) },
    body: { status: "dismissed" },
  });
  assert.equal(dismissed.status, 200);
});

test("admin quality counters require admin", async () => {
  const anon = await call(adminQuality);
  assert.equal(anon.status, 401);
  const r = await call(adminQuality, { token: "admin-token" });
  assert.equal(r.status, 200);
  assert.ok(r.json.quality.total_approved >= 5);
  assert.equal(r.json.quality.open_reports, 0); // resolved in the previous test
});

test("search: overlong query is rejected, hostile punctuation cannot break or()", async () => {
  const long = await call(pairs, { query: { q: "a".repeat(201) } });
  assert.equal(long.status, 400);
  const hostile = await call(pairs, { query: { q: "学生,(老师)%_*" } });
  assert.equal(hostile.status, 200);
  assert.equal(hostile.json.ok, true);
  const { searchOr } = require("../lib/search");
  const orStr = searchOr("a,(b)%_c*", false);
  for (const cond of orStr.split(",")) {
    const value = cond.slice(cond.indexOf(".", cond.indexOf(".") + 1) + 1);
    assert.ok(!/[(),]/.test(value), `unsanitized or() value: ${cond}`);
  }
});

test("stats: hsk/domain filters narrow the counts (cross-filtered breakdowns)", async () => {
  const byDomain = await call(stats, { query: { domain: "talim" } });
  assert.equal(byDomain.status, 200);
  assert.equal(byDomain.json.stats.total_approved, 4); // seed rows 1,2,3,5
  assert.equal(byDomain.json.stats.by_hsk["HSK 2"], 1);
  const byBoth = await call(stats, { query: { domain: "talim", hsk: "1" } });
  assert.equal(byBoth.json.stats.total_approved, 2); // seed rows 1,2
  assert.equal(byBoth.json.stats.by_domain.talim, 2);
  assert.equal(byBoth.json.stats.by_domain.tabiat_obhavo, 0);
  const bad = await call(stats, { query: { hsk: "9" } });
  assert.equal(bad.status, 400);
  const badDomain = await call(stats, { query: { domain: "hack" } });
  assert.equal(badDomain.status, 400);
});

test("word page: crawlable HTML with examples, audio and JSON-LD", async () => {
  const r = await call(wordPage, { query: { word: "学生" } });
  assert.equal(r.status, 200);
  assert.match(r.headers["Content-Type"], /text\/html/);
  assert.ok(r.raw.includes("<title>学生"), "title contains the word");
  assert.ok(r.raw.includes("DefinedTerm"), "JSON-LD present");
  assert.ok(r.raw.includes("audio/uzhz-000001.mp3"), "synthesized audio link present");
  assert.ok(r.raw.includes("Men talabaman."), "uzbek example translation present");
  assert.ok(r.raw.includes('rel="canonical"'), "canonical link present");
  // Vercel rewrite passes the percent-encoded segment through literally
  const encoded = await call(wordPage, { query: { word: "%E5%AD%A6%E7%94%9F" } });
  assert.equal(encoded.status, 200);
  assert.ok(encoded.raw.includes("uzhz-000001"));
  const missing = await call(wordPage, { query: { word: "不存在词xyz" } });
  assert.equal(missing.status, 404);
  const bad = await call(wordPage, { query: { word: "<script>" } });
  assert.equal(bad.status, 400);
});

test("sitemap: XML with home + every HSK word URL", async () => {
  const r = await call(sitemap);
  assert.equal(r.status, 200);
  assert.match(r.headers["Content-Type"], /application\/xml/);
  assert.ok(r.raw.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(r.raw.includes("https://ozbek-xitoy-korpusi.vercel.app/soz/%E5%AD%A6%E7%94%9F"), "encoded 学生 URL");
  assert.ok((r.raw.match(/<loc>/g) || []).length > 2000, "2k+ word URLs");
});

test("dispatcher: pretty URLs /sitemap.xml and /soz/:word reach their handlers", async () => {
  const dispatch = require("../api/[...route]");
  const sm = await call(dispatch, { url: "/sitemap.xml" });
  assert.equal(sm.status, 200);
  assert.ok(sm.raw.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  const wp = await call(dispatch, { url: "/soz/%E5%AD%A6%E7%94%9F" });
  assert.equal(wp.status, 200);
  assert.ok(wp.raw.includes("uzhz-000001"));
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

test("pretty admin link: /admin rewrites to the app (?view=admin), token page not routed", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf-8"));
  const rw = cfg.rewrites.find(r => r.source === "/admin");
  assert.ok(rw, "/admin rewrite exists in root vercel.json");
  assert.equal(rw.destination, "/site/index.html?view=admin");
  assert.ok(!cfg.rewrites.some(r => String(r.destination).includes("admin.html")),
    "local-only token page must not be routed in production");
  const prep = fs.readFileSync(path.join(__dirname, "..", "scripts", "prepare_vercel.py"), "utf-8");
  assert.ok(prep.includes('"/admin"') && prep.includes("/index.html?view=admin"),
    "prepared vercel-deploy carries the /admin rewrite");
  // A rewrite destination query never reaches client JS (location.search keeps
  // the original URL), so the app must also detect the /admin pathname itself.
  const app = fs.readFileSync(path.join(__dirname, "..", "site", "app.js"), "utf-8");
  assert.ok(app.includes('=== "/admin"'), "app.js detects the /admin pathname (rewrite query is invisible to the browser)");
  // Multi-segment API paths: Vercel's filesystem matcher only routes ONE
  // segment to api/[...route] in production (/api/foo/bar was a platform
  // 404), so vercel.json rewrites them onto the single-segment function
  // with ?route=<full rest> for the dispatcher (pathnameOf).
  const apiRw = cfg.rewrites.find(r => r.source === "/api/:seg/:rest+");
  assert.ok(apiRw, "multi-segment /api rewrite exists in root vercel.json");
  assert.equal(apiRw.destination, "/api/:seg?route=:seg/:rest+");
  assert.ok(prep.includes('"/api/:seg/:rest+"'), "prepared deploy carries the multi-segment API rewrite");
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

test("dispatcher resolves rewritten multi-segment requests (?route=…)", async () => {
  // How Vercel delivers /api/admin/stats after the vercel.json rewrite:
  // the function sees the single-segment URL plus ?route=admin/stats.
  const dispatch = require("../api/[...route]");
  // (trailing space included: Vercel's rewrite substitution appends one)
  const stats = await call(dispatch, {
    url: "/api/admin?route=admin/stats%20", query: { route: "admin/stats " }, token: "admin-token",
  });
  assert.equal(stats.status, 200);
  assert.equal(stats.json.stats.users, 2);

  const one = await call(dispatch, { url: "/api/pairs?route=pairs/1", query: { route: "pairs/1" } });
  assert.equal(one.status, 200);
  assert.equal(one.json.pair.id, 1);
});
