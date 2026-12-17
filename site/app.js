"use strict";
/* Visual layer: mark <html> as JS-enabled (gates reveal animations) and apply
 * the saved / OS-preferred theme before any view logic runs. */
document.documentElement.classList.add("js");
try {
  // The site always opens in dark mode. The toggle still works during a visit.
  document.documentElement.dataset.theme = "dark";
} catch { /* theme is cosmetic — ignore */ }
/* O‘zbek-xitoy o‘quv parallel korpusi — frontend.
 * Modes: production (Supabase Auth + /api/* serverless), local Python dev
 * server, and browser demo (no config — clearly labelled, no privileges).
 * Backend contract: docs/API.md. */

const PAGE = 50;
const LS_KEY = "corpus_local_additions";
const LS_USERS = "corpus_demo_users", LS_SESSION = "corpus_demo_session";
const PROTECTED_VIEWS = ["add", "mine", "admin", "profile"];
/* Views a guest (not signed in) can open; every other section needs an account. */
const GUEST_VIEWS = ["home", "login", "register", "reset"];
/* Site maintenance switch (set in the admin panel). While it is on, everyone except admins sees the maintenance page. */
let siteMaintenance = { enabled: false, message: "" };
const SITE_CLOSED_VIEWS = ["login", "register", "reset", "maintenance"];
const siteClosedForMe = () => siteMaintenance.enabled && !isAdminUser();

/* ---------------- state ---------------- */
let DATA = [], page = 0, currentView = "home";
let currentUser = null, profile = null, dataLoaded = false, dataError = "";
let currentAudio = null, currentAudioBtn = null, currentTtsBtn = null;
let wordSet = new Set(), maxWordLen = 1;
let productionApi = false, localApi = false;
let minePage = 1, adminPage = 1, pairsPage = 1, usersPage = 1, adminSection = "queue";
let pendingAdminView = false; // set by the /admin deep link (?view=admin / #admin)
let apiRows = null, apiSearchKey = "", apiSearchError = "";
let apiSearchTotal = 0, apiSearchPages = 1;
let apiSearchController = null, apiSearchRequest = 0;
let publicStats = null, profileCountsLoadedFor = "";
let statsFilter = { hsk: "" };

/* ---------------- Supabase client (public anon key only) ---------------- */
let supabaseClient = null;
try {
  if (window.SUPABASE_URL && window.SUPABASE_ANON_KEY && window.supabase?.createClient) {
    supabaseClient = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  }
} catch { supabaseClient = null; }
const SUPA_ON = Boolean(supabaseClient);
const AUTH_ON = () => SUPA_ON || localApi || productionApi;
const gated = () => AUTH_ON() && !currentUser;

/* ---------------- tiny helpers ---------------- */
const $ = id => document.getElementById(id);
const els = {};
function grabEls() {
  els.q = $("q"); els.level = $("level"); els.lesson = $("lesson"); els.direction = $("direction");
  els.whole = $("whole"); els.onlyChecked = $("onlyChecked"); els.showPinyin = $("showPinyin"); els.kwic = $("kwic"); els.syntax = $("showSyntax");
  els.list = $("list"); els.stats = $("stats"); els.pageInfo = $("pageInfo");
  els.prev = $("prev"); els.next = $("next");
}
grabEls();
let lessonWordsById = new Map(); // lesson id -> Set of textbook words (offline filter)
function lessonLoadFailed() {
  if (!els.lesson) return;
  els.lesson.disabled = true;
  els.lesson.innerHTML = '<option value="">Darslar yuklanmadi</option>';
}
async function loadLessons() {
  try {
    const resp = await fetch("hsk_lessons.json");
    if (!resp.ok) { lessonLoadFailed(); return; }
    const lessons = await resp.json();
    if (!Array.isArray(lessons) || !lessons.length || !els.lesson) { lessonLoadFailed(); return; }
    const byBook = new Map();
    for (const les of lessons) {
      lessonWordsById.set(les.id, new Set(les.words || []));
      if (!byBook.has(les.book)) byBook.set(les.book, []);
      byBook.get(les.book).push(les);
    }
    let html = '<option value="">Barcha darslar</option>';
    for (const book of [...byBook.keys()].sort((a, b) => a - b)) {
      html += `<optgroup label="HSK ${book} (《HSK标准教程${book}》)">`;
      for (const les of byBook.get(book)) {
        const name = les.lesson ? `${les.lesson}-dars: ${les.title}` : "Qo'shimcha so'zlar (补充)";
        html += `<option value="${escAttr(les.id)}">${esc(name)} (${(les.words || []).length})</option>`;
      }
      html += "</optgroup>";
    }
    const prevLesson = els.lesson.value;
    els.lesson.innerHTML = html;
    if (prevLesson && lessonWordsById.has(prevLesson)) els.lesson.value = prevLesson;
    const lessonParam = new URLSearchParams(window.location.search).get("lesson");
    if (lessonParam && lessonWordsById.has(lessonParam)) els.lesson.value = lessonParam;
    render();
  } catch { lessonLoadFailed(); }
}
loadLessons();

/* ---------------- favorites & collections ----------------
 * Local-first (localStorage works in every mode incl. guests); when the
 * Supabase-backed API is available (production + signed in + migration
 * applied) favorites sync to /api/favorites instead. */
const FAV_LS_KEY = "corpus_favorites_v1", COLL_LS_KEY = "corpus_collections_v1";
let favMode = "local"; // "local" | "api"
let favByKey = new Map(); // key -> snapshot record
let favCollections = []; // collection names
let rowByKey = new Map(); // fav key -> last painted row (toggle/report lookups)
function favKeyOf(r) { return r.uid ? `u:${r.uid}` : (r.id != null ? `id:${r.id}` : `zh:${r.zh}`); }
function favSnapshot(r) {
  return {
    key: favKeyOf(r), pair_id: r.id != null ? Number(r.id) : null, fav_id: null,
    zh: r.zh || r.zh_hans || "", uz: r.uz || "", pinyin: r.pinyin || "",
    target_word: r.target_word || "", hsk: r.hsk || null,
    audio: r.audio || "", collection: "", note: "", ts: Date.now(),
  };
}
function favLoadLocal() {
  try {
    const items = JSON.parse(localStorage.getItem(FAV_LS_KEY) || "[]");
    favByKey = new Map(items.filter(x => x && x.key).map(x => [x.key, x]));
    favCollections = JSON.parse(localStorage.getItem(COLL_LS_KEY) || "[]");
  } catch { favByKey = new Map(); favCollections = []; }
}
function favSaveLocal() {
  try {
    localStorage.setItem(FAV_LS_KEY, JSON.stringify([...favByKey.values()]));
    localStorage.setItem(COLL_LS_KEY, JSON.stringify(favCollections));
  } catch { /* storage unavailable — favorites live in memory only */ }
}
function favIsTableMissing(e) { return e?.payload?.code === "TABLE_MISSING" || e?.status === 503; }
async function trySyncFavorites() {
  if (!productionApi || !currentUser) return;
  try {
    const r = await apiRequest("/api/favorites");
    favMode = "api";
    favByKey = new Map();
    for (const f of (r.favorites || [])) {
      if (!f.pair) continue;
      const snap = favSnapshot(f.pair);
      snap.fav_id = f.id; snap.collection = f.collection || ""; snap.note = f.note || "";
      snap.ts = f.created_at ? (Date.parse(f.created_at) || Date.now()) : Date.now();
      favByKey.set(snap.key, snap);
    }
    const cols = await apiRequest("/api/collections").catch(() => null);
    if (cols?.collections) favCollections = [...new Set(cols.collections.map(c => c.name))];
    favSaveLocal(); paintFavStates();
    if (currentView === "favorites") renderFavorites();
  } catch { /* table missing / offline: local mode stays */ }
}
function paintFavStates() {
  document.querySelectorAll("[data-fav-toggle]").forEach(b => {
    const on = favByKey.has(b.dataset.favToggle);
    b.classList.toggle("is-fav", on);
    b.textContent = on ? "★" : "☆";
    b.setAttribute("aria-pressed", String(on));
  });
}
async function toggleFavorite(key) {
  const existing = favByKey.get(key);
  if (existing) {
    favByKey.delete(key);
    paintFavStates();
    if (currentView === "favorites") renderFavorites();
    favSaveLocal();
    toast("Sevimlilardan olib tashlandi");
    if (favMode === "api" && existing.fav_id != null) {
      try { await apiRequest(`/api/favorites?id=${existing.fav_id}`, { method: "DELETE" }); }
      catch { /* local removal stands; server copy may drift until next sync */ }
    }
    return;
  }
  const row = rowByKey.get(key);
  if (!row) return;
  const snap = favSnapshot(row);
  favByKey.set(key, snap);
  paintFavStates();
  favSaveLocal();
  toast("Sevimlilarga qo'shildi ★");
  if (favMode === "api" && snap.pair_id != null) {
    try {
      const r = await apiRequest("/api/favorites", { method: "POST", body: { pair_id: snap.pair_id, collection: snap.collection || undefined } });
      if (r.favorite) snap.fav_id = r.favorite.id;
      favSaveLocal();
    } catch (e) {
      if (favIsTableMissing(e)) { favMode = "local"; }
      else { favByKey.delete(key); paintFavStates(); favSaveLocal(); toast(`Qo'shib bo'lmadi: ${e.message}`, "err"); }
    }
  }
}
async function reportPair(key) {
  const row = rowByKey.get(key);
  if (!row) return;
  if (!currentUser) { toast("Xabar yuborish uchun avval kiring.", "err"); showView("login"); return; }
  const reason = window.prompt("Nimasi noto'g'ri? (tarjima, pinyin, ovoz...)");
  if (reason == null) return;
  const clean = reason.trim();
  if (!clean) { toast("Sabab yozing.", "err"); return; }
  let suggestedZh = null, suggestedUz = null;
  if (window.confirm("Tuzatilgan variantni ham yuborasizmi? Admin tasdiqlasa, korpusdagi juftlik yangilanadi. (Bekor = faqat xabar)")) {
    suggestedZh = window.prompt("To'g'ri xitoycha variant:", row.zh)?.trim() || null;
    suggestedUz = window.prompt("To'g'ri o'zbekcha tarjima:", row.uz)?.trim() || null;
  }
  try {
    const r = await apiRequest("/api/reports", {
      method: "POST",
      body: {
        pair_id: Number(row.id), reason: clean,
        ...(suggestedZh ? { suggested_zh: suggestedZh } : {}),
        ...(suggestedUz ? { suggested_uz: suggestedUz } : {}),
      },
    });
    toast(
      (suggestedZh || suggestedUz) && r.suggestion_saved === false
        ? "Xabar yuborildi. (Tuzatish taklifi hozircha saqlanmadi — admin faqat xabarni ko'radi.)"
        : (suggestedZh || suggestedUz)
          ? "Xabar yuborildi. Tuzatish admin tasdiqlagach korpusga qo'llanadi."
          : "Xabar yuborildi. Admin ko'rib chiqadi.",
      "ok");
  } catch (e) {
    toast(`Xabar yuborilmadi: ${e.message}`, "err");
  }
}
function renderFavorites() {
  const list = $("favList");
  if (!list) return;
  const sel = $("favCollection");
  const cur = sel?.value || "";
  const names = [...new Set([...favCollections, ...[...favByKey.values()].map(f => f.collection).filter(Boolean)])].sort();
  if (sel) {
    sel.innerHTML = '<option value="">Barcha to\'plamlar</option>'
      + names.map(n => `<option value="${escAttr(n)}"${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("");
  }
  const items = [...favByKey.values()]
    .filter(f => !cur || f.collection === cur)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0));
  const countEl = $("favCount");
  if (countEl) countEl.textContent = favByKey.size ? `${favByKey.size} ta sevimli gap` : "";
  if (!items.length) {
    list.innerHTML = `<div class="empty">Hali sevimli gaplar yo‘q. Qidiruv natijalaridagi ☆ tugmasini bosing.</div>`;
    return;
  }
  list.innerHTML = items.map(f => `
    <article class="pair fav-item">
      <div class="cols">
        <div class="col zh-col"><div class="lang zh">Xitoycha (X)</div>
          <div class="maintext zh-text">${esc(f.zh)}</div>
          ${f.pinyin ? `<div class="pinyin">${esc(f.pinyin)}</div>` : ""}</div>
        <div class="col uz-col"><div class="lang uz">O‘zbekcha (Y)</div>
          <div class="maintext">${esc(f.uz)}</div></div>
      </div>
      <div class="meta">
        ${f.hsk ? `<span class="tag">HSK ${f.hsk}</span>` : ""}
        ${f.target_word ? `<span class="tag">so‘z: ${esc(f.target_word)}</span>` : ""}
      </div>
      <div class="fav-actions">
        <label class="fav-coll-wrap">To‘plam:
          <select class="fav-coll-sel" data-fav-coll="${escAttr(f.key)}" aria-label="To'plam">
            <option value="">Umumiy</option>
            ${names.map(n => `<option value="${escAttr(n)}"${f.collection === n ? " selected" : ""}>${esc(n)}</option>`).join("")}
          </select>
        </label>
        <button class="play" type="button" aria-label="Xitoycha gapni tinglash" data-audio="${escAttr(f.audio || "")}" data-zh="${escAttr(f.zh)}">▶ Tinglash</button>
        <button type="button" class="btn-ghost small" data-fav-remove="${escAttr(f.key)}">✕ Olib tashlash</button>
      </div>
    </article>`).join("");
}
favLoadLocal();
/* Shareable search links: /?q=<so'z>&whole=1 opens search pre-filled
 * (used by the crawlable /soz/<word> pages' "batafsil qidirish" links). */
const initialParams = new URLSearchParams(window.location.search);
const initialQ = (initialParams.get("q") || "").slice(0, 200);
/* Admin deep link: the pretty /admin URL rewrites to this page with
 * ?view=admin (vercel.json, scripts/prepare_vercel.py; local server.py
 * redirects /admin here). #admin works too. The pathname check matters:
 * a rewrite destination query is NOT visible in location.search in the
 * browser (verified on vercel.app — /admin landed on home), while the
 * browser URL path stays "/admin". */
const wantsAdminView = initialParams.get("view") === "admin"
  || window.location.hash === "#admin"
  || window.location.pathname.replace(/\/+$/, "") === "/admin";
if (wantsAdminView) pendingAdminView = true;

async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function demoUsers() { try { return JSON.parse(localStorage.getItem(LS_USERS) || "[]"); } catch { return []; } }
function saveDemoUsers(u) { localStorage.setItem(LS_USERS, JSON.stringify(u)); }
function demoSessionUser() {
  const em = localStorage.getItem(LS_SESSION);
  return demoUsers().find(u => u.email === em) || null;
}
function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
function escAttr(s) { return esc(s).replace(/"/g, "&quot;"); }
/* Synthesized mp3 path for imported corpus rows (same rule as lib/supabase.js
 * mapPair): rows 1–10000 with no submitter have files in audio/ (reviewed_by
 * does not matter — an admin may retract and re-approve an imported row). */
function rowAudioPath(r) {
  if (r.audio || r.audio_url) return r.audio || r.audio_url;
  const id = Number(r.id);
  if (r.submitted_by == null && Number.isInteger(id) && id >= 1 && id <= 10000) {
    return `audio/uzhz-${String(id).padStart(6, "0")}.mp3`;
  }
  return "";
}
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function normUz(s) { return (s || "").toLowerCase().replace(/[ʻʼ‘’`´]/g, "'"); }
function normPin(s, isQuery = false) {
  let t = (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ü/g, "u");
  if (isQuery) t = t.replace(/u:/g, "u").replace(/v/g, "u");
  return t;
}
function uzTokens(s) { return normUz(s).split(/[\s,.;:!?()«»"“”]+/u).filter(Boolean); }
function setMsg(id, text, cls) {
  const m = $(id);
  if (m) { m.textContent = text || ""; m.className = "form-msg " + (cls || ""); }
}
function toast(text, type = "ok") {
  const wrap = $("toasts");
  if (!wrap) return;
  const el = document.createElement("div");
  el.className = "toast " + type;
  el.textContent = text;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

/* Large centred notice for important results (registration, sent messages). Closes on click or after 7 s. */
function bigNotice(title, text = "", type = "ok") {
  document.querySelector(".big-notice")?.remove();
  const el = document.createElement("div");
  el.className = "big-notice " + type;
  el.setAttribute("role", "alert");
  el.innerHTML = `<div class="big-notice-card">
    <strong class="big-notice-title">${esc(title)}</strong>
    ${text ? `<p>${esc(text)}</p>` : ""}
    <button type="button" class="btn-primary">Yopish</button>
  </div>`;
  const close = () => el.remove();
  el.addEventListener("click", e => { if (e.target === el || e.target.closest("button")) close(); });
  document.body.appendChild(el);
  setTimeout(close, 7000);
}

/* ---------------- API client (Bearer JWT forwarded to RLS) ---------------- */
async function apiRequest(path, { method = "GET", body, signal, auth = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && supabaseClient) {
    const { data } = await supabaseClient.auth.getSession();
    const token = data?.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(path, {
    method, headers, signal,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error || `Server xatosi (${response.status})`);
    error.status = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

/* ---------------- text utils: segmentation + highlight ---------------- */
function segmentZh(text) {
  if (!wordSet.size) return text;
  const out = []; let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (!/[\u4e00-\u9fff]/.test(ch)) { i++; continue; }
    let hit = "";
    for (let ln = Math.min(maxWordLen, text.length - i); ln >= 2; ln--) {
      const t = text.slice(i, i + ln);
      if (wordSet.has(t)) { hit = t; break; }
    }
    if (hit) { out.push(hit); i += hit.length; } else { out.push(ch); i++; }
  }
  return out.join(" ");
}
function hl(text, q, whole, kind) {
  const safe = esc(text);
  if (!q) return safe;
  const pat = escRe(esc(q));
  let re;
  try {
    re = (whole && kind === "uz")
      ? new RegExp(`(?<![\\p{L}\\p{M}'’\\-])${pat}(?![\\p{L}\\p{M}'’\\-])`, "giu")
      : new RegExp(pat, "gi");
  } catch { return safe; }
  return safe.replace(re, m => `<mark>${m}</mark>`);
}
/* Pinyin tone colouring: wraps each tone-marked syllable in <span class="ty tN">.
 * Works on already-escaped HTML from hl(); only runs that contain a tone vowel
 * match, so <mark> tags and plain words are left untouched. */
const TONE_VOWELS = { 1: "āēīōūǖ", 2: "áéíóúǘ", 3: "ǎěǐǒǔǚ", 4: "àèìòùǜ" };
function toneOf(syllable) {
  for (const t of [1, 2, 3, 4]) if ([...TONE_VOWELS[t]].some(v => syllable.includes(v))) return t;
  return 0;
}
function toneify(html) {
  return String(html).replace(/[\p{L}]*[āēīōūǖáéíóúǘǎěǐǒǔǚàèìòùǜ][\p{L}]*/gu, syl => {
    const t = toneOf(syl);
    return t ? `<span class="ty t${t}">${syl}</span>` : syl;
  });
}
function tokenMatches(r, token, whole) {
  const q = token.toLowerCase();
  if (!whole) {
    // Pinyin is compared space-insensitively: rows store syllables spaced
    // ("xué xí") while users type "xuexi" / "xuéxí" — compact both sides.
    return (r.zh || "").toLowerCase().includes(q)
      || normUz(r.uz).includes(normUz(token))
      || normPin(r.pinyin).replace(/\s+/g, "").includes(normPin(token, true).replace(/\s+/g, ""))
      || (r.target_word || "").toLowerCase().includes(q);
  }
  const segTokens = (r.zh_seg || "").split(/\s+/).filter(Boolean);
  if (segTokens.includes(token.trim())) return true;
  if (!segTokens.length && (r.zh || "").includes(token.trim())) return true;
  if (!/[\u4e00-\u9fff]/.test(token)) {
    const pinCompact = normPin(r.pinyin).replace(/\s+/g, "");
    if (pinCompact.includes(normPin(token, true).replace(/\s+/g, ""))) return true;
  }
  return uzTokens(r.uz).includes(normUz(token));
}
function matches(r, qRaw, whole) {
  if (!qRaw) return true;
  // Multiple keywords are AND-ed (each token may match a different field),
  // mirroring the server's per-keyword or() groups in lib/search.js.
  return qRaw.trim().split(/\s+/).filter(Boolean).every(t => tokenMatches(r, t, whole));
}
/* KWIC concordance window: ±24 chars around the first (case-insensitive)
 * occurrence, match highlighted. All segments are escaped before <mark>. */
function kwicText(text, q) {
  const raw = String(text || "");
  if (!q || !raw) return esc(raw);
  const idx = raw.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return esc(raw);
  const W = 24;
  const start = Math.max(0, idx - W);
  const end = Math.min(raw.length, idx + q.length + W);
  return (start > 0 ? "…" : "") + esc(raw.slice(start, idx))
    + "<mark>" + esc(raw.slice(idx, idx + q.length)) + "</mark>"
    + esc(raw.slice(idx + q.length, end)) + (end < raw.length ? "…" : "");
}

/* ---------------- syntactic scheme (rule-based heuristic) ----------------
 * Shallow clause analysis of the Chinese side: S (subject) / P (predicate) /
 * O (object) / X (adverbial/prepositional) / M (modifier) / F (function word).
 * This is an AUTOMATIC GUESS from function-word classes + a common-verb
 * lexicon + word order — NOT a verified linguistic annotation. The UI labels
 * it "taxminiy" (estimated). Ambiguous noun/verb words (学习, 工作, …) are
 * resolved by context heuristics. */
const SYN_PRON = new Set(["我", "你", "他", "她", "我们", "你们", "他们", "她们", "这", "那", "这儿", "那儿", "这里", "那里", "自己", "大家", "别人"]);
const SYN_QWORD = new Set(["什么", "谁", "哪", "哪些", "哪个", "哪儿", "怎么", "为什么", "多少", "几", "多大", "怎样"]);
const SYN_PREP = new Set(["在", "从", "向", "跟", "对", "给", "为", "为了", "由", "于", "自", "自从", "到", "离", "往", "朝", "按照", "通过", "经过", "沿着", "比", "除了"]);
const SYN_CONJ = new Set(["因为", "所以", "但是", "可是", "不过", "然而", "如果", "虽然", "然后", "而且", "不但", "不仅", "要不然", "不然", "并且"]);
const SYN_ADV = new Set(["不", "没", "没有", "别", "很", "太", "最", "真", "也", "都", "就", "才", "还", "又", "再", "已经", "正在", "刚", "刚刚", "马上", "立刻", "经常", "常常", "总是", "有时", "会", "能", "可以", "应该", "必须", "肯定", "一定", "好像", "似乎", "要", "一起", "一般", "一直", "一共"]);
const SYN_PART = new Set(["了", "着", "过", "吧", "吗", "呢", "啊", "呀", "嘛", "啦"]);
const SYN_PASSIVE = new Set(["被", "让", "使"]);
const SYN_NUM = new Set(["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "百", "千", "万", "亿", "零"]);
const SYN_MEASURE = new Set(["个", "本", "位", "条", "张", "台", "次", "场", "家", "名", "件", "双", "只", "头", "辆", "间", "所", "座", "层", "份", "些", "样", "点", "回", "岁", "元", "年", "月", "日", "天", "小时", "分钟", "秒"]);
const SYN_ADJ = new Set(["好", "大", "小", "多", "少", "高", "低", "长", "短", "远", "近", "快", "慢", "早", "晚", "新", "旧", "难", "易", "贵", "忙", "累", "饿", "渴", "冷", "热", "暖", "凉", "舒服", "漂亮", "干净", "胖", "瘦", "强", "弱", "深", "浅", "宽", "窄", "高兴", "快乐", "白", "黑", "红", "蓝", "绿", "黄", "亮", "暗", "便宜", "好吃", "好看", "好听", "好玩", "容易", "困难", "简单", "复杂", "安全", "方便", "热闹", "安静", "严格", "认真", "有意思", "没意思", "差", "坏"]);
/* Verb-object compounds tokenized as one word (开门, 吃晚饭, 睡觉…): predicate
 * candidates only mid-clause (i>0), so sentence-initial topics stay subjects. */
const SYN_VO = new Set(["开门", "关门", "睡觉", "回家", "出来", "进来", "回去", "出去", "起来", "开会", "开学", "毕业", "结婚", "生病", "请假", "休假", "出差", "落山", "吃晚饭", "吃早饭", "吃午饭", "看书", "读书", "写字", "坐车", "下车", "上车", "过去", "下雨", "卖出", "放在", "迟到", "写作业", "看画", "治感冒"]);
const SYN_INTENS = new Set(["很", "太", "最", "真", "不"]);
const SYN_VERB = new Set(["是", "有", "在", "去", "来", "看", "见", "听", "说", "吃", "喝", "买", "卖", "给", "做", "住", "走", "跑", "想", "知道", "认识", "觉得", "希望", "需要", "喜欢", "爱", "恨", "怕", "帮", "帮助", "告诉", "问", "回答", "笑", "哭", "坐", "站", "睡", "起床", "穿", "戴", "拿", "放", "开", "关", "进", "出", "回", "到", "参观", "等", "找", "开始", "结束", "准备", "决定", "选择", "参加", "介绍", "欢迎", "谢谢", "用", "使用", "叫", "姓", "打电话", "发短信", "上网", "玩", "开车", "游泳", "唱歌", "跳舞", "画画", "旅行", "请", "送", "接", "带", "来", "离开", "到达", "通过", "经过", "访问", "听见", "看见", "忘", "记住", "明白", "懂", "会", "愿意", "打算", "继续", "停止", "完成", "成功", "失败", "病", "休息", "锻炼", "运动", "吃饭", "喝水", "上班", "下班", "上学", "放学", "上", "包", "种", "醒", "落", "帮忙", "照顾", "扫", "洗", "唱", "写", "读", "画", "盖", "织", "打扰", "成为", "得到", "获得", "收到", "发现", "认为", "计划", "影响", "提高", "改变", "发展", "保护", "建设", "创造", "生产", "出版", "发表"]);
const SYN_AMBIG = new Set(["工作", "学习", "生活", "活动", "游戏", "练习", "复习", "预习", "讨论", "研究", "检查", "修理", "打扫", "购物", "比赛", "表演", "训练", "劳动"]);
const SYN_LABELS = { S: "Egasi", P: "Kesim", O: "To‘ldiruvchi", X: "Hol", M: "Aniqlovchi", F: "Yordamchi so‘z", Q: "Aniqlanmagan" };

function synType(t) {
  if (t === "是") return "cop";
  if (t === "的" || t === "地") return "de";
  if (t === "得") return "de";
  if (SYN_PRON.has(t)) return "pron";
  if (SYN_QWORD.has(t)) return "qword";
  if (SYN_CONJ.has(t)) return "conj";
  if (t === "把") return "ba";
  if (SYN_PREP.has(t)) return "prep";
  if (SYN_PASSIVE.has(t)) return "func";
  if (SYN_ADV.has(t)) return "adv";
  if (SYN_PART.has(t)) return "part";
  if (SYN_NUM.has(t) || /^\d+$/.test(t)) return "num";
  if (t.length > 1 && /^[\d一二三四五六七八九十百千万亿零]/.test(t)) return "num"; // 一百个, 三小时…
  if (SYN_MEASURE.has(t)) return "measure";
  return "content";
}
function synIsVerbCand(tokens, types, i) {
  const t = tokens[i];
  if (types[i] === "cop") return true;
  if (types[i] !== "content") return false;
  if (SYN_ADJ.has(t) && i > 0 && (SYN_INTENS.has(tokens[i - 1]) || SYN_ADV.has(tokens[i - 1]))) return true;
  // intensifier+adjective fused token (很白, 真好) as predicate
  if (t.length > 1 && SYN_INTENS.has(t[0]) && SYN_ADJ.has(t.slice(1))) return true;
  // Locative 上/下 after a noun (桌子上, 书下面) is not a verb — only a
  // following content object makes 上 a verb (上夜班, 上课).
  if ((t === "上" || t === "下") && !(tokens[i + 1] && types[i + 1] === "content")) return false;
  if (SYN_VERB.has(t)) return true;
  // verb+aspect fused tokens (包了, 醒过, 睡着) whose stem is a known verb
  if ((t.endsWith("了") || t.endsWith("过") || t.endsWith("着")) && SYN_VERB.has(t.slice(0, -1))) return true;
  // verb-object compounds (开门, 吃晚饭) — predicate only when not clause-initial topic
  if (SYN_VO.has(t)) return i > 0;
  // verb+numeral fused tokens (喝一杯, 看三本书) mid-clause
  if (i > 0 && t.length >= 2 && SYN_VERB.has(t[0]) && /[\d一二三四五六七八九十]/.test(t[1])) return true;
  // resultative compounds (卖出, 包好) and 变+adj change-of-state (变少, 变冷)
  if (t.length >= 2 && SYN_VERB.has(t[0]) && "出完好在".includes(t[1])) return true;
  if (t.endsWith("干净") && SYN_VERB.has(t[0])) return true;
  if (t.startsWith("变") && SYN_ADJ.has(t.slice(1))) return true;
  if (t === "还有") return true; // fused adverb+existential 有
  if (t.length >= 2 && SYN_ADJ.has(t[0]) && t.slice(1) === "多") return true; // 冷多了 comparative
  if (SYN_AMBIG.has(t)) {
    const next = tokens[i + 1];
    if (next && types[i + 1] === "content" && !SYN_AMBIG.has(next)) return true;
    const prev = tokens[i - 1] || "";
    if (SYN_ADV.has(prev) || types[i - 1] === "pron" || types[i - 1] === "de") return true;
  }
  return false;
}
function synSegment(tokens) {
  const types = tokens.map(synType);
  const roles = new Array(tokens.length).fill(null);
  const handled = new Set();
  // 把-construction: fronted object between 把 and the verb gets role O.
  tokens.forEach((t, i) => {
    if (t !== "把") return;
    roles[i] = "F"; handled.add(i);
    for (let j = i + 1; j < tokens.length; j++) {
      if (synIsVerbCand(tokens, types, j) || types[j] === "prep" || types[j] === "conj" || types[j] === "part") break;
      roles[j] = "O"; handled.add(j);
    }
  });
  // Prepositional phrases: prep + its noun phrase (until the main verb).
  tokens.forEach((t, i) => {
    if (types[i] !== "prep" || roles[i]) return;
    roles[i] = "X"; handled.add(i);
    for (let j = i + 1; j < tokens.length; j++) {
      if (roles[j] || synIsVerbCand(tokens, types, j) || types[j] === "prep" || types[j] === "conj") break;
      // a following pronoun/adverb starts a new clause （在博物馆里别人看画…）
      if (j > i + 1 && (types[j] === "pron" || types[j] === "adv")) break;
      roles[j] = "X"; handled.add(j);
    }
  });
  let verbFound = false;
  for (let i = 0; i < tokens.length; i++) {
    if (roles[i]) continue;
    const type = types[i], t = tokens[i];
    if (!verbFound && t === "怎么") { roles[i] = "X"; continue; }
    if (!verbFound && synIsVerbCand(tokens, types, i)) { roles[i] = "P"; verbFound = true; continue; }
    if (!verbFound) {
      if (type === "adv") roles[i] = "X";
      else if (type === "num" || type === "measure" || type === "de") roles[i] = "M";
      else if (type === "pron" || type === "qword" || type === "content") roles[i] = "S";
      else roles[i] = "F";
    } else {
      if (synIsVerbCand(tokens, types, i)) roles[i] = "P";
      else if (type === "num" || type === "measure" || type === "de") roles[i] = "M";
      else if (type === "content" || type === "pron" || type === "qword") roles[i] = "O";
      else if (type === "adv") roles[i] = "X";
      else roles[i] = "F";
    }
  }
  // Bare adjective predicate: no verb found — a leftover adjective token in
  // predicate position (这本书便宜, 天气好) becomes the predicate.
  if (!roles.includes("P")) {
    for (let i = 1; i < tokens.length; i++) {
      if (roles[i] === "S" && types[i] === "content" && SYN_ADJ.has(tokens[i])) { roles[i] = "P"; break; }
    }
  }
  // Locative predicate: no verb found but a medial prep exists (我在家) —
  // the prep becomes the predicate and its complement the object.
  if (!roles.includes("P")) {
    for (let i = 1; i < tokens.length; i++) {
      if (types[i] === "prep" && roles[i] === "X") {
        roles[i] = "P";
        for (let j = i + 1; j < tokens.length && handled.has(j); j++) roles[j] = "O";
        break;
      }
    }
  }
  // 的/地 modifier: token before it becomes M (aniqlovchi), marker becomes M.
  tokens.forEach((t, i) => {
    if (t === "的") {
      roles[i] = "M";
      if (i > 0 && (roles[i - 1] === "S" || roles[i - 1] === "O")) roles[i - 1] = "M";
    } else if (t === "地") {
      // Adverbial 地 (认真地学习): preceding word is a manner adverbial, not
      // the subject. Guard: noun 地 (一块地…) is followed by 的/verb-less
      // contexts — only convert when the next token is a verb candidate.
      roles[i] = "M";
      if (i > 0 && roles[i - 1] === "S" && tokens[i + 1] && tokens[i + 1] !== "的"
        && synIsVerbCand(tokens, types, i + 1)) roles[i - 1] = "X";
    }
  });
  return roles.map((r, i) => r || (types[i] === "content" ? "Q" : "F"));
}
function analyzeZhSyntax(tokensInput) {
  const clean = (tokensInput || []).map(t => String(t).trim())
    .filter(t => t && !/^[，。？！、；：,.?!;:]$/.test(t));
  if (!clean.length) return { items: [], scheme: "", badges: [] };
  const segments = [[]];
  for (const t of clean) {
    if (SYN_CONJ.has(t) && segments[segments.length - 1].length) segments.push([]);
    segments[segments.length - 1].push(t);
  }
  const items = [];
  const schemes = [];
  for (const seg of segments) {
    const roles = synSegment(seg);
    seg.forEach((t, i) => items.push({ t, role: roles[i], label: SYN_LABELS[roles[i]] || SYN_LABELS.Q }));
    const compressed = [];
    for (const r of roles) if (compressed[compressed.length - 1] !== r) compressed.push(r);
    schemes.push(compressed.join(" "));
  }
  const badges = [];
  if (clean.includes("把")) badges.push("把-konstruksiya");
  if (clean.includes("吗")) badges.push("so‘roq gap");
  if (clean.includes("被")) badges.push("majhul nisbat");
  if (clean.some((t, i) => (t === "不" || t === "没") && i + 1 < clean.length)) badges.push("inkor");
  return { items, scheme: schemes.join(" | "), badges };
}
function syntaxChips(tokens) {
  const a = analyzeZhSyntax(tokens);
  return {
    items: a.items, scheme: a.scheme, badges: a.badges,
    html: a.items.map(it => `<span class="syn-chip syn-${it.role}" title="${esc(it.label)}">${esc(it.t)}</span>`).join(""),
  };
}
function syntaxBlock(r) {
  const text = r.zh || "";
  if (!text) return "";
  const tokens = (r.zh_seg && r.zh_seg.trim() ? r.zh_seg.split(/\s+/) : segmentZh(text).split(/\s+/)).filter(Boolean);
  const s = syntaxChips(tokens);
  if (!s.items.length) return "";
  return `<div class="syntax-strip">${s.html}</div><div class="syntax-scheme">Sxema: ${esc(s.scheme)}${s.badges.length ? ` · ${esc(s.badges.join(", "))}` : ""} (taxminiy)</div>`;
}
/* Hero badge count comes from the loaded data (never hard-coded in HTML). */
function syncHeroCount() {
  const el = $("heroBadgeCount");
  const n = publicStats?.total_approved ?? (DATA.length || null);
  if (el && n != null) el.textContent = Number(n).toLocaleString();
}
function renderHeroSyntax() {
  const el = $("heroSyntax"), zh = $("heroExZh");
  if (!el || !zh) return;
  el.innerHTML = syntaxChips(segmentZh(zh.textContent).split(/\s+/).filter(Boolean)).html;
}
function filtered() {
  const q = els.q.value.trim();
  return DATA.filter(r =>
    (!els.onlyChecked.checked || r.checked) &&
    (!els.level.value || r.hsk === +els.level.value) &&
    (!els.lesson?.value || lessonWordsById.get(els.lesson.value)?.has(r.target_word)) &&
    matches(r, q, els.whole.checked));
}

/* ---------------- views ---------------- */
function applyTabAccess() {
  // Guests see only the home tab in the menu.
  // Admin tab: only for admins, in every state (this function runs on each view change).
  document.querySelectorAll("#appTabs button").forEach(b => {
    const adminOnly = b.dataset.view === "admin" && !isAdminUser();
    b.hidden = siteClosedForMe() || (gated() && b.dataset.view !== "home") || adminOnly;
  });
}
function showView(name) {
  stopAllAudio();
  applyTabAccess();
  if (gated() && !GUEST_VIEWS.includes(name)) {
    name = "login";
    setTimeout(() => setMsg("liMsg", "Davom etish uchun avval tizimga kiring.", "err"), 0);
  }
  if (siteClosedForMe() && !SITE_CLOSED_VIEWS.includes(name)) name = "maintenance";
  if (name === "admin" && !(profile?.role === "admin" || currentUser?.role === "admin")) name = "mine";
  currentView = name;
  document.querySelectorAll(".tabs button").forEach(b => {
    const active = b.dataset.view === name;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach(v => { v.hidden = v.id !== "view-" + name; });
  syncTopNav();
  if (name === "search") { render(); syncControlsSticky(); }
  if (name === "home") syncHeroCount();
  if (name === "home" || name === "favorites") {
    // Search renders overwrite the brand stats line — restore the corpus total.
    if (publicStats?.total_approved != null) {
      els.stats.textContent = `${Number(publicStats.total_approved).toLocaleString()} juftlik · HSK 3.0 (2021) · pinyin va ovoz`;
    } else if (DATA.length) {
      els.stats.textContent = `${DATA.length.toLocaleString()} gap juftligi · HSK 3.0 (2021) · pinyin va ovoz`;
    }
    if (name === "home" && productionApi && !publicStats) loadPublicStats();
  }
  if (name === "maintenance") $("maintText").textContent = siteMaintenance.message || "";
  if (name === "stats") renderStats();
  if (name === "mine") renderMine();
  if (name === "favorites") renderFavorites();
  if (name === "admin") renderAdmin();
  if (name === "profile") { fillProfile(); syncAdminMsgForm(); }
  if (name === "learn") {
    renderLearnErrors();
    syncGrammarAsk();
    // Resume an in-progress session instead of rebuilding it on every visit.
    if (learnQueue.length && learnQueueLevel === learnLevel && learnIdx < learnQueue.length) {
      renderLearnStats();
      renderLearnCard();
    } else {
      renderLearn();
    }
  }
  const heading = document.querySelector(`#view-${name} h2, #view-${name} h1`);
  if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  window.scrollTo({ top: 0 });
}
/* In the learn section the top menu is replaced by the 5-item study menu. */
function syncTopNav() {
  const inLearn = currentView === "learn";
  $("appTabs").hidden = inLearn;
  $("learnTabs").hidden = !inLearn;
}
function isAdminUser() { return profile?.role === "admin" || currentUser?.role === "admin"; }
/* After a successful login/register: honour a pending /admin deep link. */
function postAuthView() {
  if (pendingAdminView) {
    pendingAdminView = false;
    if (isAdminUser()) { showView("admin"); return; }
    showView("search");
    if (currentUser) toast("Bu hisob admin emas — admin panel ochilmadi.", "err");
    return;
  }
  showView("search");
}
window.addEventListener("hashchange", () => {
  if (window.location.hash !== "#admin") return;
  if (isAdminUser()) { pendingAdminView = false; showView("admin"); }
  else if (gated()) { pendingAdminView = true; showView("login"); }
  else { pendingAdminView = false; showView("admin"); }
});
function setSessionUI(initial = false) {
  applyMaintenance();
  syncAiChat();
  if (currentUser) startHeartbeat();
  const isAdmin = profile?.role === "admin" || currentUser?.role === "admin";
  $("authGuest").hidden = !!currentUser;
  $("authUser").hidden = !currentUser;
  syncTopNav();
  $("tabAdmin").hidden = !isAdmin;
  const notice = $("authNotice");
  if (notice) {
    notice.hidden = SUPA_ON;
    notice.textContent = productionApi
      ? "Production API rejimi: hisob va hissa amallari Supabase orqali himoyalangan."
      : localApi
      ? "Lokal server rejimi: hisoblar shu kompyuterda (data/users.json) saqlanadi. Birinchi ro‘yxatdan o‘tgan foydalanuvchi admin bo‘ladi."
      : "Demo rejim (statik sayt): hisob faqat shu brauzerda saqlanadi va boshqa qurilmada ishlamaydi. Jonli hisoblar uchun Supabase ulanishi kerak (README).";
  }
  if (currentUser) $("authUserName").textContent = currentUser.name || profile?.name || currentUser.email || "";
  if (initial) showView(currentUser ? "search" : "home");
}

/* ---------------- search ---------------- */
function apiSearchParams() {
  const params = new URLSearchParams({ page: String(page + 1), limit: String(PAGE), sort: "id" });
  const q = els.q.value.trim();
  if (q) params.set("q", q);
  if (els.whole.checked) params.set("whole", "1");
  if (els.onlyChecked.checked) params.set("checked", "1");
  if (els.level.value) params.set("hsk", els.level.value);
  if (els.lesson?.value) params.set("lesson", els.lesson.value);
  return params;
}
function skeletonCards(n = 3) {
  return Array.from({ length: n }, () =>
    `<div class="skel-card" aria-hidden="true"><div class="skel-line tiny"></div><div class="skel-line"></div><div class="skel-line short"></div></div>`).join("");
}
function resetSearch() {
  els.q.value = ""; els.level.value = ""; if (els.lesson) els.lesson.value = "";
  els.whole.checked = false; els.onlyChecked.checked = false;
  if (els.direction) els.direction.value = "zh-uz";
  if (els.kwic) els.kwic.checked = false;
  if (els.syntax) els.syntax.checked = false;
  if (els.showPinyin) els.showPinyin.checked = true;
  page = 0;
  if (productionApi) { apiRows = null; apiSearchKey = ""; }
  render();
  els.q.focus();
}
function render() {
  // Remember the search so the word and worksheet pages can return to it.
  try { sessionStorage.setItem("corpus_last_search", `?tab=search&q=${encodeURIComponent(els.q.value.trim())}`); } catch (e) {}
  if (productionApi) { renderApiSearch(); return; }
  const rows = filtered();
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  page = Math.min(page, pages - 1);
  els.stats.textContent = dataError
    ? "Korpus ma’lumotlarini yuklab bo‘lmadi"
    : gated()
    ? `Mehmon rejimi · ${DATA.length.toLocaleString()} gap juftligi`
    : `Jami ${DATA.length.toLocaleString()} gap juftligi · ${rows.length.toLocaleString()} ta natija`;
  els.pageInfo.textContent = `Sahifa ${page + 1} / ${pages}`;
  els.prev.disabled = page === 0;
  els.next.disabled = page >= pages - 1;
  paintResults(rows.slice(page * PAGE, page * PAGE + PAGE));
}
async function renderApiSearch() {
  const key = apiSearchParams().toString();
  if (key === apiSearchKey && apiRows !== null) {
    els.stats.textContent = `Korpus · ${apiSearchTotal.toLocaleString()} ta natija`;
    els.pageInfo.textContent = `Sahifa ${page + 1} / ${apiSearchPages}`;
    els.prev.disabled = page <= 0;
    els.next.disabled = page >= apiSearchPages - 1;
    if (apiSearchError) {
      els.list.innerHTML = `<div class="empty" role="alert">${esc(apiSearchError)}<br><button type="button" class="retry-search btn-ghost">Qayta urinish</button></div>`;
      els.list.querySelector(".retry-search")?.addEventListener("click", () => {
        apiRows = null; apiSearchKey = ""; renderApiSearch();
      });
    } else {
      // Display toggles (KWIC/syntax/pinyin/direction) are paint-time only and
      // not part of the cache key — repaint cached rows so they take effect
      // without a refetch.
      paintResults(apiRows);
    }
    return;
  }
  const requestId = ++apiSearchRequest;
  if (apiSearchController) apiSearchController.abort();
  apiSearchController = new AbortController();
  els.list.setAttribute("aria-busy", "true");
  els.list.innerHTML = skeletonCards(3);
  els.stats.textContent = "Korpusdan qidirilmoqda…";
  els.pageInfo.textContent = "Yuklanmoqda…";
  els.prev.disabled = true;
  els.next.disabled = true;
  try {
    const result = await apiRequest(`/api/pairs?${apiSearchParams()}`, { signal: apiSearchController.signal });
    if (requestId !== apiSearchRequest) return;
    apiRows = Array.isArray(result.data) ? result.data : [];
    apiSearchKey = key;
    apiSearchError = "";
    const pagination = result.pagination || {};
    apiSearchTotal = Number(pagination.total) || 0;
    apiSearchPages = Math.max(1, Number(pagination.total_pages) || 1);
    page = Math.min(Math.max(0, (Number(pagination.page) || 1) - 1), apiSearchPages - 1);
    els.stats.textContent = `Korpus · ${apiSearchTotal.toLocaleString()} ta natija`;
    els.pageInfo.textContent = `Sahifa ${page + 1} / ${apiSearchPages}`;
    els.prev.disabled = page <= 0;
    els.next.disabled = page >= apiSearchPages - 1;
    paintResults(apiRows);
  } catch (error) {
    if (error.name === "AbortError" || requestId !== apiSearchRequest) return;
    apiRows = [];
    apiSearchKey = key;
    apiSearchError = error.message || "Qidiruv bajarilmadi. Qayta urinib ko‘ring.";
    apiSearchTotal = 0;
    apiSearchPages = 1;
    els.stats.textContent = "Korpus qidiruvi vaqtincha ishlamayapti";
    els.pageInfo.textContent = "—";
    els.prev.disabled = true;
    els.next.disabled = true;
    els.list.innerHTML = `<div class="empty" role="alert">${esc(apiSearchError)}<br><button type="button" class="retry-search btn-ghost">Qayta urinish</button></div>`;
    els.list.querySelector(".retry-search")?.addEventListener("click", () => {
      apiRows = null; apiSearchKey = ""; renderApiSearch();
    });
  } finally {
    if (requestId === apiSearchRequest) {
      els.list.setAttribute("aria-busy", "false");
      apiSearchController = null;
    }
  }
}
/* Wrap each Chinese character in already-escaped/highlighted HTML so a click opens
 * its page (word.html?w=<char>: morphology, compounds, example sentences).
 * Tags are left untouched, so <mark> highlights keep working. */
function zhCharLinks(html) {
  return html.replace(/(<[^>]+>)|([㐀-鿿])/g, (m, tag, ch) =>
    tag ? tag : `<a class="zh-char" href="word.html?w=${encodeURIComponent(ch)}" title="Belgi tahlili: morfologiya va misollar">${ch}</a>`);
}


function paintResults(rows) {
  const q = els.q.value.trim();
  const whole = els.whole.checked;
  els.list.setAttribute("aria-busy", "false");
  if (!rows.length) {
    const msg = productionApi
      ? "Hech narsa topilmadi. So‘z yozuvini, filtrlarni yoki yo‘nalishni o‘zgartirib ko‘ring."
      : dataError
        ? "Korpusni yuklab bo‘lmadi. Sahifani yangilab qayta urinib ko‘ring."
        : els.onlyChecked.checked && DATA.length
          ? "Tekshirilgan yozuvlar hali yo‘q (import qilingan gaplar tekshirilmagan)."
          : "Hech narsa topilmadi. Qidiruvni o‘zgartiring.";
    els.list.innerHTML = `<div class="empty">${esc(msg)}<br><button type="button" class="btn-ghost clear-empty">Filtrlarni tozalash</button></div>`;
    els.list.querySelector(".clear-empty")?.addEventListener("click", resetSearch);
    return;
  }
  const zhLeft = els.direction.value === "zh-uz";
  els.list.innerHTML = rows.map((r, rowIndex) => {
    const left = zhLeft
      ? { lang: "Xitoycha (X)", text: r.zh, kind: "zh", pinyin: r.pinyin }
      : { lang: "O‘zbekcha (Y)", text: r.uz, kind: "uz", pinyin: "" };
    const right = zhLeft
      ? { lang: "O‘zbekcha (Y)", text: r.uz, kind: "uz", pinyin: "" }
      : { lang: "Xitoycha (X)", text: r.zh, kind: "zh", pinyin: r.pinyin };
    rowByKey.set(favKeyOf(r), r);
    const kwic = els.kwic?.checked && q;
    const col = c => `
      <div class="col ${c.kind === "zh" ? "zh-col" : "uz-col"}">
        <div class="lang ${c.kind}">${c.lang}</div>
        <div class="maintext${c.kind === "zh" ? " zh-text" : ""}">${c.kind === "zh" ? zhCharLinks(kwic ? kwicText(c.text, q) : hl(c.text, q, whole, c.kind)) : (kwic ? kwicText(c.text, q) : hl(c.text, q, whole, c.kind))}</div>
        ${c.pinyin && els.showPinyin.checked ? `<div class="pinyin">${toneify(hl(c.pinyin, q, whole, "pinyin"))}</div>` : ""}
        ${c.kind === "zh" && els.syntax?.checked ? syntaxBlock(r) : ""}
      </div>`;
    return `
    <article class="pair" style="--d:${Math.min(rowIndex, 14) * 45}ms">
      <div class="cols">${col(left)}${col(right)}</div>
      <div class="meta">
        <span>Manba: ${esc(r.source)}</span>
        ${r.hsk ? `<span class="tag">HSK ${esc(String(r.hsk))}</span>` : ""}
        ${r.target_word ? `<a class="tag word-link" href="word.html?w=${encodeURIComponent(r.target_word)}" title="Bu so‘zning morfologik tahlili, birikmalari va misol gaplari">🔍 Morfologik tahlil: <b class="zh-text">${esc(r.target_word)}</b> ↗</a>` : ""}
        ${r.checked ? '<span class="tag checked">✓ tekshirilgan</span>' : ""}
        ${r.local_pending ? '<span class="tag">Tekshiruvda (faqat bu brauzerda)</span>' : ""}
        <button class="play" type="button" aria-label="Xitoycha gapni tinglash" data-audio="${escAttr(rowAudioPath(r))}" data-zh="${escAttr(r.zh || "")}">▶ Tinglash</button>
        <button type="button" class="fav-btn${favByKey.has(favKeyOf(r)) ? " is-fav" : ""}" data-fav-toggle="${escAttr(favKeyOf(r))}" aria-pressed="${favByKey.has(favKeyOf(r))}" aria-label="Sevimlilarga qo'shish" title="Sevimlilarga qo'shish">${favByKey.has(favKeyOf(r)) ? "★" : "☆"}</button>
        ${productionApi ? `<button type="button" class="report-btn" data-report="${escAttr(favKeyOf(r))}" aria-label="Xato haqida xabar berish" title="Xato haqida xabar berish">⚑</button>` : ""}
      </div>
    </article>`;
  }).join("");
  /* .play clicks are handled by one delegated listener (see wiring) so that
   * pairCard() buttons in mine/admin/preview work too. */
}
/* Idle label/aria per button: the normal ".play" buttons use the defaults; the
 * "Sekin tinglash" button sets data-idle / data-idle-aria in learnExampleHtml. */
function resetPlayBtn(btn) {
  clearReading(readingTarget(btn));
  btn.disabled = false;
  btn.textContent = btn.dataset.idle || "▶ Tinglash";
  btn.classList.remove("play-error", "is-playing");
  btn.setAttribute("aria-label", btn.dataset.idleAria || "Xitoycha gapni tinglash");
}
function failedPlayBtn(btn) {
  btn.disabled = false;
  btn.textContent = "Ovoz mavjud emas";
  btn.classList.remove("is-playing");
  btn.classList.add("play-error");
  btn.setAttribute("aria-label", "Bu gap uchun ovoz topilmadi");
}
/* "Karaoke" sweep: while a sentence is playing, its Chinese text is filled
 * left→right in accent colour (CSS: .zh-text.is-reading uses --p). */
function readingTarget(btn) {
  return btn?.closest?.(".pair, .learn-card, .fav-item")?.querySelector(".zh-text") || null;
}
function setReadingProgress(el, p) {
  if (!el) return;
  el.classList.add("is-reading");
  el.style.setProperty("--p", `${Math.max(0, Math.min(100, p * 100)).toFixed(1)}%`);
}
function clearReading(el) {
  if (!el) return;
  el.classList.remove("is-reading");
  el.style.removeProperty("--p");
}
/* Browser TTS fallback (zh-CN voice) for rows without an mp3 file — user
 * submissions, pending preview, offline use — so EVERY row can be listened to. */
function speakZh(btn, text, rate = 0.92) {
  if (!text || !("speechSynthesis" in window)) return false;
  try {
    if (currentTtsBtn && currentTtsBtn !== btn) resetPlayBtn(currentTtsBtn);
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "zh-CN";
    const voice = window.speechSynthesis.getVoices().find(v => /^zh[-_]/i.test(v.lang));
    if (voice) u.voice = voice;
    if (!voice && !btn.dataset.voicesRetried) {
      // Voices often load asynchronously; retry once they arrive.
      btn.dataset.voicesRetried = "1";
      window.speechSynthesis.addEventListener("voiceschanged", () => speakZh(btn, text, rate), { once: true });
      return true;
    }
    u.rate = rate;
    btn.disabled = false;
    btn.textContent = "⏸ To‘xtatish";
    btn.setAttribute("aria-label", "Ovozni to‘xtatish");
    btn.classList.remove("play-error");
    btn.classList.add("is-playing");
    currentTtsBtn = btn;
    const readEl = readingTarget(btn);
    // boundary events report the character index being spoken (when the engine sends them)
    u.onboundary = e => { if (typeof e.charIndex === "number") setReadingProgress(readEl, e.charIndex / text.length); };
    u.onend = u.onerror = () => {
      clearReading(readEl);
      if (currentTtsBtn === btn) { resetPlayBtn(btn); currentTtsBtn = null; }
    };
    window.speechSynthesis.speak(u);
    return true;
  } catch { return false; }
}
function stopAllAudio() {
  try { if (currentAudio) currentAudio.pause(); } catch {}
  try { window.speechSynthesis?.cancel(); } catch {}
  if (currentTtsBtn) { resetPlayBtn(currentTtsBtn); currentTtsBtn = null; }
}
/* Audio sources in priority order: Supabase Storage CDN (SUPABASE_URL from config.js),
 * the local audio/ folder only when served from localhost (scripts/server.py),
 * then the GitHub raw copy. */
function audioSources(path) {
  if (path.startsWith("http")) return [path];
  const rel = path.replace(/^\/+/, "");
  const list = [];
  if (rel.startsWith("audio/") && window.SUPABASE_URL) {
    const base = String(window.SUPABASE_URL).replace(/\/+$/, "");
    list.push(`${base}/storage/v1/object/public/audio/${encodeURIComponent(rel.slice("audio/".length))}`);
  }
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) list.push(new URL(`../${rel}`, location.href).href);
  list.push(`https://raw.githubusercontent.com/abdumahkamoripov5-ui/ozbek-xitoy-korpusi/main/${rel}`);
  return list;
}
/* The ONE playback path for every listen button (".play" and "Sekin tinglash"):
 * CDN mp3 → other mp3 sources → browser TTS. data-slow="1" plays at 0.75×. */
function playAudio(btn) {
  const slow = btn.dataset.slow === "1";
  if (currentTtsBtn === btn && window.speechSynthesis?.speaking) {
    window.speechSynthesis.cancel();
    resetPlayBtn(btn);
    currentTtsBtn = null;
    return;
  }
  if (currentAudioBtn === btn && currentAudio && !currentAudio.paused) { currentAudio.pause(); return; }
  if (currentAudio) currentAudio.pause();
  if (currentTtsBtn && window.speechSynthesis?.speaking) {
    window.speechSynthesis.cancel();
    resetPlayBtn(currentTtsBtn);
    currentTtsBtn = null;
  }
  const path = btn.dataset.audio || "";
  const text = btn.dataset.zh || "";
  if (!path) {
    if (!speakZh(btn, text, slow ? 0.75 : 0.92)) failedPlayBtn(btn);
    return;
  }
  const audio = new Audio();
  const sources = audioSources(path);
  let srcIdx = -1, sourceAttempt = 0;
  currentAudio = audio;
  currentAudioBtn = btn;
  btn.disabled = true;
  btn.textContent = "Yuklanmoqda…";
  btn.setAttribute("aria-label", "Ovoz yuklanmoqda");
  const readEl = readingTarget(btn);
  audio.defaultPlaybackRate = audio.playbackRate = slow ? 0.75 : 1;
  audio.addEventListener("timeupdate", () => {
    if (audio.duration && Number.isFinite(audio.duration)) setReadingProgress(readEl, audio.currentTime / audio.duration);
  });
  const reset = () => resetPlayBtn(btn);
  const failed = () => {
    /* mp3 missing/unreachable everywhere — fall back to browser TTS */
    if (speakZh(btn, text, slow ? 0.75 : 0.92)) return;
    failedPlayBtn(btn);
  };
  const nextSource = () => {
    srcIdx++;
    if (srcIdx >= sources.length) { failed(); return; }
    audio.src = sources[srcIdx];
    audio.load();
    playCurrentSource();
  };
  const playCurrentSource = () => {
    const attempt = ++sourceAttempt;
    audio.play().catch(() => {
      if (attempt !== sourceAttempt) return;
      nextSource();
    });
  };
  audio.addEventListener("play", () => {
    btn.disabled = false;
    btn.textContent = "⏸ To‘xtatish";
    btn.setAttribute("aria-label", "Ovozni to‘xtatish");
    btn.classList.remove("play-error");
    btn.classList.add("is-playing");
  });
  audio.addEventListener("pause", reset);
  audio.addEventListener("ended", reset);
  audio.addEventListener("error", () => nextSource());
  nextSource();
}

/* ---------------- statistics ---------------- */
function bars(el, entries) {
  if (!el) return;
  const max = entries.length ? Math.max(...entries.map(([, value]) => Number(value) || 0), 1) : 1;
  el.innerHTML = entries.map(([label, n]) => `
    <div class="bar-row"><span>${esc(label)}</span>
    <span class="bar"><i style="width:${Math.round(n / max * 100)}%"></i></span>
    <span class="cnt">${Number(n).toLocaleString()}</span></div>`).join("")
    || '<p class="hint">Ma’lumot yo‘q</p>';
}
function counter(items) { const m = new Map(); for (const x of items) m.set(x, (m.get(x) || 0) + 1); return m; }
const fmt = v => (v == null || Number.isNaN(Number(v))) ? "—" : Number(v).toLocaleString();

function renderStats() {
  if (productionApi) {
    if (publicStats) renderPublicStats();
    else loadPublicStats();
    return;
  }
  if (!DATA.length) return;
  const rows = DATA.filter(r =>
    (!statsFilter.hsk || r.hsk === +statsFilter.hsk) &&
    true);
  const withAudio = rows.filter(r => r.audio).length;
  const targetWords = new Set(rows.map(r => r.target_word).filter(Boolean));
  const words = targetWords.size
    ? targetWords.size
    : new Set(rows.flatMap(r => (r.zh_seg || "").split(/\s+/).filter(Boolean))).size;
  const avg = words ? (rows.length / words).toFixed(1).replace(".", ",") : "0";
  const checkedCount = rows.filter(r => r.checked).length;
  $("topUzBlock").hidden = false;
  $("topZhBlock").hidden = false;
  $("statCards").innerHTML = [
    [rows.length, "gap juftliklari"],
    [words, "noyob so‘zlar"],
    [withAudio, "ovozli gaplar"],
    [checkedCount, "tekshirilgan"],
    [rows.length - checkedCount, "tekshirilmagan"],
    [avg, "o‘rtacha gap / so‘z"],
  ].map(([n, l]) => `<div class="stat-card"><span class="num">${esc(String(n))}</span><span class="lbl">${esc(l)}</span></div>`).join("");
  bars($("byLevel"), [...counter(rows.map(r => r.hsk ? `HSK ${r.hsk}` : "Darajasiz"))].sort((a, b) => a[0].localeCompare(b[0])));
  const uzCounts = counter(rows.flatMap(r => (r.uz.match(/[\p{L}][\p{L}\p{M}'’\-]*/gu) || [])
    .map(w => normUz(w)).filter(w => w.length > 1)));
  bars($("topUz"), [...uzCounts].sort((a, b) => b[1] - a[1]).slice(0, 15));
  const zhCounts = counter(rows.flatMap(r => [...r.zh].filter(ch => /\p{Script=Han}/u.test(ch))));
  bars($("topZh"), [...zhCounts].sort((a, b) => b[1] - a[1]).slice(0, 15));
  renderHomeStats({
    total_approved: DATA.length, unique_words: new Set(DATA.flatMap(r => (r.zh_seg || "").split(/\s+/).filter(Boolean))).size,
    with_audio: DATA.filter(r => r.audio).length, checked: DATA.filter(r => r.checked).length,
  });
}
/* Home-page numbers from the release corpus file (site/corpus_stats.json, built by
 * scripts/build_word_pages.py), so they match the corpus, not the database row count. */
let corpusStats = null;
async function loadCorpusStats() {
  if (corpusStats) return corpusStats;
  try {
    const r = await fetch("corpus_stats.json");
    if (r.ok) corpusStats = await r.json();
  } catch { /* keep server numbers */ }
  return corpusStats;
}
async function loadPublicStats(force = false) {
  if (!productionApi) return;
  if (publicStats && !force) { renderPublicStats(); return; }
  const msg = $("statsMsg");
  if (msg) { msg.textContent = "Statistika yuklanmoqda…"; msg.className = "form-msg"; }
  try {
    const params = new URLSearchParams();
    if (statsFilter.hsk) params.set("hsk", statsFilter.hsk);
    const qs = params.toString();
    const response = await apiRequest(`/api/stats${qs ? `?${qs}` : ""}`, { auth: false });
    publicStats = response.stats || {};
    await loadCorpusStats();
    syncHeroCount();
    renderPublicStats();
    if (msg) {
      msg.textContent = (statsFilter.hsk)
        ? "Filtrlangan statistika: ko‘rsatkichlar tanlangan kesimda hisoblandi."
        : "Serverdagi korpus bo‘yicha yangilangan statistika.";
      msg.className = "form-msg ok";
    }
  } catch (error) {
    if (msg) { msg.textContent = `Statistikani yuklab bo‘lmadi: ${error.message}`; msg.className = "form-msg err"; }
    $("statCards").innerHTML = "";
    bars($("byLevel"), []);
  }
}
function renderPublicStats() {
  const s = publicStats || {};
  const unchecked = s.total_unchecked != null ? s.total_unchecked
    : (s.total_approved != null && s.checked != null ? s.total_approved - s.checked : null);
  /* Unfiltered: the corpus file is the source of truth (same numbers as the home page). */
  const c = !statsFilter.hsk && corpusStats ? corpusStats : null;
  const total = c ? c.total : s.total_approved;
  const uniq = c ? c.unique_words : s.unique_words;
  const checkedN = c ? c.checked : s.checked;
  const uncheckedN = c ? c.total - c.checked : unchecked;
  const audioN = c ? c.with_audio : s.with_audio;
  $("statCards").innerHTML = [
    [total, "korpus juftliklari"],
    [uniq, "noyob so‘zlar"],
    [checkedN, "tekshirilgan"],
    [uncheckedN, "tekshirilmagan"],
    [audioN, "ovozli yozuvlar"],
    [s.total_pending, "kutilayotgan hissalar"],
  ].map(([n, label]) => `<div class="stat-card"><span class="num">${esc(fmt(n))}</span><span class="lbl">${esc(label)}</span></div>`).join("");
  bars($("byLevel"), Object.entries(s.by_hsk || {}).sort((a, b) => a[0].localeCompare(b[0])));
  const wordEntries = arr => Array.isArray(arr) ? arr.map(x => [x.word, x.count]) : [];
  const topUz = wordEntries(s.top_uz), topZh = wordEntries(s.top_zh);
  $("topUzBlock").hidden = !topUz.length;
  $("topZhBlock").hidden = !topZh.length;
  if (topUz.length) bars($("topUz"), topUz);
  if (topZh.length) bars($("topZh"), topZh);
  const byMonth = Array.isArray(s.by_month) ? s.by_month.map(x => [x.month, x.count]) : [];
  $("byMonthBlock").hidden = !byMonth.length;
  if (byMonth.length) bars($("byMonth"), byMonth);
  const contrib = Array.isArray(s.top_contributors) ? s.top_contributors.map(x => [x.name, x.count]) : [];
  $("topContributorsBlock").hidden = !contrib.length;
  if (contrib.length) bars($("topContributors"), contrib);
  // Filtered stats describe a subset — they must not overwrite the home cards.
  if (!statsFilter.hsk) {
    renderHomeStats(corpusStats ? {
      ...s, total_approved: corpusStats.total, unique_words: corpusStats.unique_words,
      with_audio: corpusStats.with_audio, checked: corpusStats.checked,
    } : s);
  }
}
function renderHomeStats(s) {
  const el = $("homeStats");
  if (el) {
    el.innerHTML = [
      [s.total_approved, "gap juftligi"],
      [s.unique_words, "noyob so‘z"],
      [s.with_audio, "ovozli yozuv"],
      [s.checked, "tekshirilgan yozuv"],
    ].map(([n, label]) => `<div class="home-stat"><span class="num">${esc(fmt(n))}</span><span class="lbl">${esc(label)}</span></div>`).join("");
  }
  const statsLine = $("stats");
  if (statsLine && s.total_approved != null) {
    statsLine.textContent = `${Number(s.total_approved).toLocaleString()} juftlik · HSK 3.0 (2021) · pinyin va ovoz`;
  }
}

/* ---------------- data loading (non-production modes) ---------------- */
function mapSupaRow(r) {
  return {
    id: r.id, uid: "s-" + r.id, zh: r.zh || "", zh_seg: r.zh_seg || "",
    pinyin: r.pinyin || "", uz: r.uz || "", hsk: r.hsk,
    source: r.source || "", license: r.license || "", checked: Boolean(r.reviewed_by),
    audio: r.audio_url || (r.submitted_by == null && Number.isInteger(Number(r.id))
      ? `audio/uzhz-${String(r.id).padStart(6, "0")}.mp3` : null),
    target_word: r.target_word || "", status: r.status, submitted_by: r.submitted_by || null,
  };
}
function localAdditions() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch { return []; }
}
async function loadData(force = false) {
  if (dataLoaded && !force) return;
  if (productionApi) {
    dataError = "";
    DATA = [];
    dataLoaded = true;
    loadPublicStats(force);
    render();
    return;
  }
  let loaded = false;
  dataError = "";
  if (supabaseClient && currentUser) {
    try {
      const { data, error } = await supabaseClient.from("pairs").select("*")
        .eq("status", "approved").order("id");
      if (!error && data) { DATA = data.map(mapSupaRow); loaded = true; }
    } catch { /* fall back below */ }
  }
  if (!loaded) {
    try {
      const response = await fetch("data.json");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Noto‘g‘ri ma’lumot formati");
      // scripts/build_site.py omits fields that equal these on every corpus row.
      const SITE_DEFAULTS = {
        source: "AI sintetik (HSK 3.0 so‘zlari asosida)",
        license: "AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)",
        status: "approved",
        year: null,
      };
      for (const r of rows) {
        for (const [k, v] of Object.entries(SITE_DEFAULTS)) if (!(k in r)) r[k] = v;
        if (!("audio" in r) && /^(uzhz|book)-/.test(String(r.uid || ""))) r.audio = `audio/${r.uid}.mp3`;
      }
      DATA = rows;
    } catch {
      DATA = [];
      dataError = "data.json yuklanmadi";
    }
    for (const rec of localAdditions()) {
      DATA.push({
        id: DATA.length + 1, uid: "local", zh: rec.text_x, zh_seg: segmentZh(rec.text_x || ""),
        pinyin: rec.pinyin || "", uz: rec.text_y, hsk: rec.hsk ?? null, source: rec.source,
        license: "Foydalanuvchi qo‘shgan (brauzerda)", checked: false, audio: null,
        target_word: "", local_pending: true,
      });
    }
  }
  DATA.forEach((r, i) => { if (!r.uid || String(r.uid).startsWith("local")) r.id = i + 1; });
  dataLoaded = true;
  render(); renderStats();
}

/* ---------------- contributions ---------------- */
function statusBadge(st) {
  const label = st === "approved" ? "Tasdiqlandi" : st === "rejected" ? "Rad etildi" : "Kutilmoqda";
  return `<span class="tag st-${escAttr(st || "pending")}">${label}</span>`;
}
function pairCard(r, retryIndex = null) {
  return `
  <article class="pair pending-card">
    <div class="cols">
      <div class="col zh-col"><div class="lang zh">Xitoycha (X)</div>
        <div class="maintext zh-text">${esc(r.zh)}</div>
        ${r.pinyin && els.showPinyin?.checked !== false ? `<div class="pinyin">${esc(r.pinyin)}</div>` : ""}
        ${els.syntax?.checked && /[\u4e00-\u9fff]/.test(r.zh || "") ? syntaxBlock(r) : ""}
      </div>
      <div class="col uz-col"><div class="lang uz">O‘zbekcha (Y)</div>
        <div class="maintext">${esc(r.uz)}</div>
      </div>
    </div>
    <div class="meta">
      <span>Manba: ${esc(r.source)}</span>${r.hsk ? `<span class="tag">HSK ${esc(String(r.hsk))}</span>` : ""}
      ${statusBadge(r.status)}
      ${r.created_at ? `<span class="tag">${esc(String(r.created_at).replace("T", " ").slice(0, 16))}</span>` : ""}
      ${r.zh && /[\u4e00-\u9fff]/.test(r.zh) ? `<button class="play" type="button" aria-label="Xitoycha gapni tinglash" data-audio="${escAttr(rowAudioPath(r))}" data-zh="${escAttr(r.zh)}">▶ Tinglash</button>` : ""}
    </div>
    ${r.status === "rejected" && r.reject_reason ? `<p class="reject-reason">Rad etish sababi: ${esc(r.reject_reason)}</p>` : ""}
    ${retryIndex !== null && r.status === "rejected" ? `<button type="button" class="retry-pair" data-retry-index="${retryIndex}">Tahrirlab qayta yuborish</button>` : ""}
  </article>`;
}
function updatePager(previousId, nextId, infoId, pagination) {
  const pageNumber = Number(pagination?.page) || 1;
  const totalPages = Math.max(1, Number(pagination?.total_pages) || 1);
  $(previousId).disabled = pageNumber <= 1;
  $(nextId).disabled = pageNumber >= totalPages;
  $(infoId).textContent = `Sahifa ${pageNumber} / ${totalPages} · ${Number(pagination?.total || 0).toLocaleString()} ta`;
}
function renderContributionItems(list, items) {
  list.innerHTML = items.length
    ? items.map((record, index) => pairCard(record, index)).join("")
    : '<div class="empty">Hali hissa yubormagansiz. “Gap qo‘shish”dan birinchi juftlikni yuboring.</div>';
  list.querySelectorAll(".retry-pair").forEach(button => button.addEventListener("click", () => {
    const record = items[Number(button.dataset.retryIndex)];
    $("fZh").value = record.zh || "";
    $("fPin").value = record.pinyin || "";
    $("fUz").value = record.uz || "";
    $("fHsk").value = record.hsk ? String(record.hsk) : "";
    $("fSource").value = record.source || "";
    showView("add");
    updatePreview();
    setMsg("fMsg", "Rad etilgan juftlik tahrirlash uchun ko‘chirildi. O‘zgartirib qayta yuboring.", "");
  }));
}
async function renderMine() {
  const list = $("mineList");
  if (!list) return;
  if (productionApi && currentUser) {
    setMsg("mineMsg", "Hissalar yuklanmoqda…");
    try {
      const response = await apiRequest(`/api/my/contributions?page=${minePage}&limit=${PAGE}`);
      updatePager("minePrev", "mineNext", "minePageInfo", response.pagination);
      setMsg("mineMsg", "");
      renderContributionItems(list, response.contributions || []);
    } catch (error) {
      setMsg("mineMsg", `Hissalarni olib bo‘lmadi: ${error.message}`, "err");
      list.innerHTML = '<div class="empty">Qayta urinish uchun bo‘limga qayta kiring.</div>';
    }
  } else if (supabaseClient && currentUser) {
    setMsg("mineMsg", "Yuklanmoqda…");
    const { data, error } = await supabaseClient.from("pairs").select("*")
      .eq("submitted_by", currentUser.id).order("created_at", { ascending: false });
    if (error) { setMsg("mineMsg", "Xato: " + error.message, "err"); return; }
    setMsg("mineMsg", "");
    renderContributionItems(list, data);
  } else if (localApi && currentUser) {
    setMsg("mineMsg", "Yuklanmoqda…");
    try {
      const r = await fetch("/api/my/contributions");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Xato");
      setMsg("mineMsg", "");
      renderContributionItems(list, d.contributions || []);
    } catch (e) { setMsg("mineMsg", "Xato: " + e.message, "err"); }
  } else {
    const items = localAdditions();
    setMsg("mineMsg", items.length ? "Demo rejim: bu yozuvlar faqat shu brauzerda (admin ularni ko‘rmaydi)." : "");
    list.innerHTML = items.length
      ? items.map(rec => pairCard({ zh: rec.text_x, uz: rec.text_y, pinyin: "", source: rec.source, status: "pending" })).join("")
      : '<div class="empty">Hali hissa yubormagansiz.</div>';
  }
}

/* ---------------- admin ---------------- */
async function renderAdmin() {
  // Panel/subnav state is mode-independent; only the data source differs.
  const overview = $("adminOverview");
  if (overview) overview.hidden = !productionApi;
  document.querySelectorAll("[data-admin-panel]").forEach(panel => {
    panel.hidden = panel.dataset.adminPanel !== adminSection;
  });
  document.querySelectorAll("[data-admin-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.adminView === adminSection);
    button.setAttribute("aria-pressed", String(button.dataset.adminView === adminSection));
  });
  if (productionApi) {
    if (profile?.role !== "admin") return;
    return renderProductionAdmin();
  }
  if (adminSection !== "queue") {
    // Local/demo modes only implement the moderation queue (scripts/server.py
    // has no admin pairs/users/stats endpoints) — stay on the queue panel.
    adminSection = "queue";
    document.querySelectorAll("[data-admin-panel]").forEach(panel => {
      panel.hidden = panel.dataset.adminPanel !== "queue";
    });
    document.querySelectorAll("[data-admin-view]").forEach(button => {
      button.classList.toggle("active", button.dataset.adminView === "queue");
    });
    const list0 = $("spAdminList");
    if (list0) list0.innerHTML = '<div class="empty">Bu bo‘lim faqat production (Supabase) rejimida ishlaydi. Lokal rejimda faqat tekshiruv navbati ochiq.</div>';
    setMsg("spAdminMsg", "");
    return;
  }
  const list = $("spAdminList");
  if (!list) return;
  if (localApi && currentUser?.role === "admin") {
    setMsg("spAdminMsg", "Yuklanmoqda…");
    const r = await fetch("/api/admin/pending").catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setMsg("spAdminMsg", "Xato: " + (d.error || "server javob bermadi"), "err"); return; }
    setMsg("spAdminMsg", "");
    const items = d.pending || [];
    if (!items.length) { list.innerHTML = '<div class="empty">Kutilayotgan hissalar yo‘q.</div>'; return; }
    list.innerHTML = items.map(rec =>
      pairCard({ zh: rec.zh_hans, uz: rec.uz, pinyin: rec.pinyin, source: rec.source_text, status: "pending", created_at: rec.submitted_at })
      + `<div class="admin-act" data-id="${escAttr(rec.pending_id)}"><input class="reject-reason-in" aria-label="Rad etish sababi" placeholder="Rad etish sababi"><button type="button" class="approve">✓ Tasdiqlash</button><button type="button" class="reject">Rad etish</button></div>`).join("");
    list.querySelectorAll(".admin-act").forEach(box => {
      const id = box.dataset.id;
      box.querySelector(".approve").addEventListener("click", () => actLocalAdmin(id, "approve", ""));
      box.querySelector(".reject").addEventListener("click", () => {
        const reason = box.querySelector(".reject-reason-in").value.trim();
        if (!reason) { setMsg("spAdminMsg", "Rad etish uchun sabab yozing.", "err"); return; }
        actLocalAdmin(id, "reject", reason);
      });
    });
    return;
  }
  if (!supabaseClient || profile?.role !== "admin") return;
  setMsg("spAdminMsg", "Yuklanmoqda…");
  const { data, error } = await supabaseClient.from("pairs").select("*")
    .eq("status", "pending").order("created_at", { ascending: true });
  if (error) { setMsg("spAdminMsg", "Xato: " + error.message, "err"); return; }
  setMsg("spAdminMsg", "");
  if (!data.length) { list.innerHTML = '<div class="empty">Kutilayotgan hissalar yo‘q.</div>'; return; }
  list.innerHTML = data.map(r => `
    ${pairCard(r)}
    <div class="admin-act" data-id="${r.id}">
      <input class="reject-reason-in" aria-label="Rad etish sababi" placeholder="Rad etish sababi (tasdiqlashda shart emas)">
      <button type="button" class="approve">✓ Tasdiqlash</button>
      <button type="button" class="reject">Rad etish</button>
    </div>`).join("");
  list.querySelectorAll(".admin-act").forEach(box => {
    const id = +box.dataset.id;
    box.querySelector(".approve").addEventListener("click", () => actAdmin(id, "approved", ""));
    box.querySelector(".reject").addEventListener("click", () => {
      const reason = box.querySelector(".reject-reason-in").value.trim();
      if (!reason) { setMsg("spAdminMsg", "Rad etish uchun sabab yozing.", "err"); return; }
      actAdmin(id, "rejected", reason);
    });
  });
}
async function loadMaintenanceAdmin() {
  try {
    const { maintenance } = await apiRequest("/api/admin/maintenance");
    $("maintEnabled").checked = maintenance.enabled;
    $("maintMessage").value = maintenance.message || "";
    setMsg("maintMsg", "");
  } catch (error) {
    setMsg("maintMsg", `Yuklab bo‘lmadi: ${error.message}`, "err");
  }
}
$("maintSave").addEventListener("click", async () => {
  const enabled = $("maintEnabled").checked;
  const message = $("maintMessage").value.trim();
  if (enabled && !window.confirm("Saytni mehmonlar va oddiy foydalanuvchilar uchun yopasizmi?")) {
    $("maintEnabled").checked = false;
    return;
  }
  $("maintSave").disabled = true;
  try {
    const { maintenance } = await apiRequest("/api/admin/maintenance", { method: "PUT", body: { enabled, message } });
    siteMaintenance = maintenance;
    setMsg("maintMsg", enabled ? "Sayt yopildi." : "Sayt ochiq.", "ok");
    toast(enabled ? "Sayt yopildi." : "Sayt ochildi.", "ok");
  } catch (error) {
    setMsg("maintMsg", `Saqlab bo‘lmadi: ${error.message}`, "err");
  } finally {
    $("maintSave").disabled = false;
  }
});
/* Guest-to-admin message box on the profile page (signed-in, non-admin users, production mode). */
function syncAdminMsgForm() {
  const form = $("adminMsgForm");
  if (!form) return;
  form.hidden = !(SUPA_ON && currentUser && !isAdminUser());
}
$("adminMsgForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const text = $("adminMsgText").value.trim();
  if (text.length < 5) { setMsg("adminMsgMsg", "Xabar kamida 5 belgidan iborat bo‘lsin.", "err"); return; }
  $("adminMsgSend").disabled = true;
  try {
    await apiRequest("/api/messages", { method: "POST", body: { message: text } });
    $("adminMsgText").value = "";
    setMsg("adminMsgMsg", "Xabaringiz adminga yuborildi. Rahmat!", "ok");
    bigNotice("Adminga yuborildi", "Sizning savolingizni admin tez orqada ko‘rib chiqadi.", "ok");
  } catch (error) {
    setMsg("adminMsgMsg", `Yuborib bo‘lmadi: ${error.message}`, "err");
    bigNotice("Xabar yuborilmadi", error.message, "err");
  } finally {
    $("adminMsgSend").disabled = false;
  }
});

/* Admin: user messages with open/read/closed status. */
async function loadAdminMessages() {
  const list = $("adminMessagesList");
  if (!list) return;
  list.innerHTML = `<p class="hint">Yuklanmoqda…</p>`;
  try {
    const { messages } = await apiRequest("/api/admin/messages?status=all");
    if (!messages.length) { list.innerHTML = `<p class="hint">Hozircha xabar yo‘q.</p>`; return; }
    list.innerHTML = messages.map(m => {
      const who = m.sender ? `${esc(m.sender.name || "Foydalanuvchi")} · ${esc(m.sender.email || "")}` : "Noma’lum foydalanuvchi";
      const when = new Date(m.created_at).toLocaleString("uz-UZ");
      return `<article class="admin-item msg-item msg-${esc(m.status)}" data-id="${m.id}">
        <header><strong>${who}</strong> <span class="hint">${esc(when)} · ${esc(m.status === "open" ? "yangi" : m.status === "read" ? "o‘qildi" : "yopildi")}</span></header>
        <p class="msg-body">${esc(m.body)}</p>
        <div class="msg-actions">
          ${m.status !== "read" ? `<button type="button" class="btn-ghost small" data-msg="read">O‘qildi</button>` : ""}
          ${m.status !== "closed" ? `<button type="button" class="btn-ghost small" data-msg="closed">Yopish</button>` : `<button type="button" class="btn-ghost small" data-msg="open">Qayta ochish</button>`}
        </div>
      </article>`;
    }).join("");
  } catch (error) {
    list.innerHTML = `<p class="form-msg err">Yuklab bo‘lmadi: ${esc(error.message)}</p>`;
  }
}
$("adminMessagesList")?.addEventListener("click", async e => {
  const btn = e.target.closest?.("[data-msg]");
  if (!btn) return;
  const id = Number(btn.closest("[data-id]").dataset.id);
  try {
    await apiRequest("/api/admin/messages", { method: "PATCH", body: { id, status: btn.dataset.msg } });
    await loadAdminMessages();
  } catch (error) {
    setMsg("adminMsgMsg", `Saqlab bo‘lmadi: ${error.message}`, "err");
  }
});

async function renderProductionAdmin() {
  if (adminSection === "site") { await loadMaintenanceAdmin(); return; }
  if (adminSection === "messages") { await loadAdminMessages(); return; }
  const listId = adminSection === "queue" ? "spAdminList"
    : adminSection === "pairs" ? "adminPairsList"
      : adminSection === "reports" ? "adminReportsList"
        : "adminUsersList";
  setMsg("spAdminMsg", "Ma’lumotlar yuklanmoqda…");
  try {
    // Overview strip (always visible) + pending badge on the queue tab.
    const statsResp = await apiRequest("/api/admin/stats").catch(() => null);
    if (statsResp) renderAdminOverview(statsResp.stats || {});
    apiRequest("/api/admin/quality").then(r => {
      const el = $("adminQuality");
      if (el && r.quality) {
        const q = r.quality;
        el.textContent = `Sifat: target_word'siz tasdiqlanganlar: ${q.null_target} · ovozsiz: ${q.null_audio} · tekshirilmagan: ${q.unchecked} · ochiq xabarlar: ${q.open_reports}`;
      }
    }).catch(() => {});
    if (adminSection === "queue") {
      const response = await apiRequest(`/api/admin/pending?page=${adminPage}&limit=${PAGE}`);
      updatePager("adminPrev", "adminNext", "adminPageInfo", response.pagination);
      renderAdminPairList($("spAdminList"), response.pending || [], true);
      updateBulkBar();
    } else if (adminSection === "pairs") {
      const params = new URLSearchParams({ page: String(pairsPage), limit: String(PAGE), sort: "-id" });
      if ($("adminStatus").value) params.set("status", $("adminStatus").value);
      if ($("adminQuery").value.trim()) params.set("q", $("adminQuery").value.trim());
      if ($("adminHsk")?.value) params.set("hsk", $("adminHsk").value);
      const response = await apiRequest(`/api/admin/pairs?${params}`);
      updatePager("pairsPrev", "pairsNext", "pairsPageInfo", response.pagination);
      renderAdminPairList($("adminPairsList"), response.pairs || [], true);
    } else if (adminSection === "reports") {
      const response = await apiRequest("/api/admin/reports?status=open");
      renderReportsList(response.reports || []);
    } else {
      const response = await apiRequest(`/api/admin/users?page=${usersPage}&limit=${PAGE}`);
      updatePager("usersPrev", "usersNext", "usersPageInfo", response.pagination);
      renderAdminUsers(response.users || []);
    }
    setMsg("spAdminMsg", "");
  } catch (error) {
    setMsg("spAdminMsg", `Admin ma’lumotlarini yuklab bo‘lmadi: ${error.message}`, "err");
    if (listId) $(listId).innerHTML = '<div class="empty">Ma’lumotni qayta yuklash uchun bo‘limni qayta tanlang.</div>';
  }
}
function adminEditForm(record) {
  const id = Number(record.id);
  const hskVal = String(record.hsk ?? "");
  const hskList = ["", "1", "2", "3"].includes(hskVal) ? ["", "1", "2", "3"] : [hskVal, "", "1", "2", "3"];
  const hskOpts = hskList.map(v =>
    `<option value="${escAttr(v)}"${hskVal === v ? " selected" : ""}>${v ? "HSK " + esc(v) : "Aniq emas"}</option>`).join("");
  return `
    <form class="admin-edit" data-edit-id="${id}" hidden>
      <label>Xitoycha gap (X)
        <textarea class="ae-zh" rows="2" required>${esc(record.zh || "")}</textarea>
      </label>
      <label>O‘zbekcha tarjima (Y)
        <textarea class="ae-uz" rows="2" required>${esc(record.uz || "")}</textarea>
      </label>
      <label>Pinyin (bo‘sh qoldirilsa avtomatik)
        <input class="ae-pin" value="${escAttr(record.pinyin || "")}">
      </label>
      <div class="form-row">
        <label>HSK darajasi <select class="ae-hsk">${hskOpts}</select></label>
      </div>
      <label>Manba
        <input class="ae-source" value="${escAttr(record.source || "")}" required>
      </label>
      <div class="admin-act">
        <button type="submit" class="approve">Saqlash</button>
        <button type="button" class="ae-cancel">Bekor qilish</button>
      </div>
    </form>`;
}
function renderAdminPairList(list, items, actions) {
  if (!items.length) { list.innerHTML = '<div class="empty">Bu bo‘limda yozuv topilmadi.</div>'; return; }
  list.innerHTML = items.map(record => {
    const id = Number(record.id);
    if (!actions) return pairCard(record);
    const st = record.status || "pending";
    const reasonInput = st === "rejected" ? "" : `
      <label class="sr-only" for="reject-${id}">Rad etish sababi</label>
      <input id="reject-${id}" class="reject-reason-in" placeholder="${st === "approved" ? "Korpusdan olish sababi (majburiy)" : "Rad etish sababi (majburiy)"}">`;
    const approveBtn = st === "approved" ? "" :
      `<button type="button" class="approve">${st === "rejected" ? "Qayta tasdiqlash" : "✓ Tasdiqlash"}</button>`;
    const rejectBtn = st === "rejected" ? "" :
      `<button type="button" class="reject">${st === "approved" ? "Korpusdan olish" : "Rad etish"}</button>`;
    return `
    ${pairCard(record)}
    <div class="admin-act" data-id="${id}">
      ${adminSection === "queue" ? `<label class="bulk-check"><input type="checkbox" class="bulk-check-in" data-id="${id}"> Tanlash</label>` : ""}
      ${reasonInput}
      ${approveBtn}${rejectBtn}
      <button type="button" class="btn-ghost small ae-toggle">✎ Tahrirlash</button>
    </div>
    ${adminEditForm(record)}`;
  }).join("");
  list.querySelectorAll(".admin-act[data-id]").forEach(box => {
    const id = Number(box.dataset.id);
    box.querySelector(".approve")?.addEventListener("click", () => actProductionAdmin(id, "approve", "", box));
    box.querySelector(".reject")?.addEventListener("click", () => {
      const reason = box.querySelector(".reject-reason-in")?.value.trim() || "";
      if (!reason) { setMsg("spAdminMsg", "Rad etish uchun sabab yozing.", "err"); toast("Rad etish uchun sabab yozing.", "err"); return; }
      actProductionAdmin(id, "reject", reason, box);
    });
    box.querySelector(".ae-toggle")?.addEventListener("click", () => {
      const form = list.querySelector(`.admin-edit[data-edit-id="${id}"]`);
      if (!form) return;
      form.hidden = !form.hidden;
      if (!form.hidden) form.querySelector(".ae-zh")?.focus();
    });
  });
  list.querySelectorAll(".admin-edit").forEach(form => {
    const id = Number(form.dataset.editId);
    form.querySelector(".ae-cancel")?.addEventListener("click", () => { form.hidden = true; });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const buttons = form.querySelectorAll("button");
      buttons.forEach(b => { b.disabled = true; });
      try {
        await apiRequest(`/api/admin/pairs/${id}`, {
          method: "PATCH",
          body: {
            zh: form.querySelector(".ae-zh").value.trim(),
            uz: form.querySelector(".ae-uz").value.trim(),
            pinyin: form.querySelector(".ae-pin").value.trim(),
            hsk: form.querySelector(".ae-hsk").value === "" ? null : Number(form.querySelector(".ae-hsk").value),
            source: form.querySelector(".ae-source").value.trim(),
          },
        });
        toast("Juftlik saqlandi.", "ok");
        setMsg("spAdminMsg", "Juftlik yangilandi.", "ok");
        apiRows = null; apiSearchKey = "";
        await renderProductionAdmin();
        setMsg("spAdminMsg", "Juftlik yangilandi.", "ok");
      } catch (error) {
        toast(`Saqlab bo‘lmadi: ${error.message}`, "err");
        setMsg("spAdminMsg", `Saqlab bo‘lmadi: ${error.message}`, "err");
        buttons.forEach(b => { b.disabled = false; });
      }
    });
  });
}
/* Maintenance: fetch the switch, then show or hide the maintenance page for this user. */
function applyMaintenance() {
  if (siteClosedForMe()) {
    if (currentView !== "maintenance" && !SITE_CLOSED_VIEWS.includes(currentView)) showView("maintenance");
  } else if (currentView === "maintenance") {
    showView("home");
  }
  applyTabAccess();
}
async function loadSiteStatus() {
  // One retry with a timeout: the status call is occasionally slow, and the site stays open if it fails.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const data = await (await fetch("/api/site-status", { signal: AbortSignal.timeout(8000) })).json();
      if (data && data.maintenance) siteMaintenance = data.maintenance;
      break;
    } catch { /* keep the site open and try again once */ }
  }
  applyMaintenance();
}

/* Presence: a signed-in user reports activity every minute; the admin list shows Online/Offline. */
let heartbeatTimer = null;
function startHeartbeat() {
  if (heartbeatTimer || !supabaseClient) return;
  const beat = async () => {
    if (!currentUser) return;
    try {
      const { data } = await supabaseClient.auth.getSession();
      const token = data?.session?.access_token;
      if (token) fetch("/api/auth/heartbeat", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    } catch { /* presence is best effort */ }
  };
  beat();
  heartbeatTimer = setInterval(beat, 60 * 1000);
}
function presenceHtml(user) {
  const seen = user.last_seen_at ? Date.parse(user.last_seen_at) : 0;
  const online = seen > 0 && Date.now() - seen < 3 * 60 * 1000;
  return `<span class="presence ${online ? "on" : "off"}">${online ? "● Online" : "○ Offline"}</span>
      <time title="Oxirgi faollik">Oxirgi faollik: ${seen ? esc(new Date(seen).toLocaleString("uz-UZ")) : "—"}</time>`;
}
function renderAdminUsers(users) {
  const myId = String(profile?.id || currentUser?.id || "");
  $("adminUsersList").innerHTML = users.length ? users.map(user => `
    <article class="admin-user">
      <div><strong>${esc(user.name || "Ism ko‘rsatilmagan")}</strong><span>${esc(user.email || "")}</span></div>
      <span>${esc(user.occupation || "Kasbi ko‘rsatilmagan")}</span>
      <span class="tag">${esc(user.role || "user")}</span>
      <time title="Ro‘yxatdan o‘tgan sana">Ro‘yxatdan: ${esc(user.created_at ? String(user.created_at).slice(0, 10) : "")}</time>
      ${presenceHtml(user)}
      ${String(user.id) === myId
        ? '<span class="hint">Siz</span>'
        : `<button type="button" class="btn-ghost small role-btn" data-user="${escAttr(user.id)}" data-role="${user.role === "admin" ? "user" : "admin"}">${user.role === "admin" ? "Foydalanuvchiga tushirish" : "Admin qilish"}</button>`}
    </article>`).join("") : '<div class="empty">Foydalanuvchilar topilmadi.</div>';
  $("adminUsersList").querySelectorAll(".role-btn").forEach(button => {
    button.addEventListener("click", async () => {
      const role = button.dataset.role;
      const verb = role === "admin" ? "admin qilishni" : "foydalanuvchiga tushirishni";
      if (!window.confirm(`Ushbu foydalanuvchini ${verb} tasdiqlaysizmi?`)) return;
      button.disabled = true;
      try {
        await apiRequest(`/api/admin/users/${button.dataset.user}`, { method: "PATCH", body: { role } });
        toast(role === "admin" ? "Foydalanuvchi admin bo‘ldi." : "Foydalanuvchi roli tushirildi.", "ok");
        await renderProductionAdmin();
      } catch (error) {
        toast(`Rolni o‘zgartirib bo‘lmadi: ${error.message}`, "err");
        button.disabled = false;
      }
    });
  });
}
function renderAdminOverview(stats) {
  const host = $("adminOverview");
  if (host) {
    host.innerHTML = [
      [stats.pending, "Kutilmoqda", Number(stats.pending) > 0],
      [stats.approved, "Tasdiqlangan", false],
      [stats.checked, "Tekshirilgan", false],
      [stats.users, "Foydalanuvchilar", false],
    ].map(([value, label, alert]) =>
      `<div class="stat-card${alert ? " is-alert" : ""}"><span class="num">${esc(fmt(value))}</span><span class="lbl">${esc(label)}</span></div>`).join("");
  }
  const badge = $("adminPendingBadge");
  if (badge) {
    const n = Number(stats.pending) || 0;
    badge.hidden = n <= 0;
    badge.textContent = n > 0 ? String(n) : "";
  }
}
function bulkCheckedIds() {
  return [...document.querySelectorAll("#spAdminList .bulk-check-in:checked")].map(cb => Number(cb.dataset.id));
}
function updateBulkBar() {
  const bar = $("bulkBar");
  if (!bar) return;
  const ids = bulkCheckedIds();
  bar.hidden = !ids.length || adminSection !== "queue";
  $("bulkCount").textContent = ids.length ? `${ids.length} ta tanlangan` : "";
}
async function bulkAct(action) {
  const ids = bulkCheckedIds();
  if (!ids.length) return;
  let reason = "";
  if (action === "reject") {
    reason = window.prompt("Rad etish sababi (hammasiga qo'llanadi):")?.trim() || "";
    if (!reason) { toast("Rad etish uchun sabab yozing.", "err"); return; }
  }
  const btn = action === "approve" ? $("bulkApproveBtn") : $("bulkRejectBtn");
  if (btn) btn.disabled = true;
  let ok = 0;
  for (const id of ids) {
    if (await actProductionAdmin(id, action, reason, null, { skipRefresh: true })) ok++;
  }
  if (btn) btn.disabled = false;
  toast(`${ok}/${ids.length} ta juftlik ${action === "approve" ? "tasdiqlandi" : "rad etildi"}.`, ok ? "ok" : "err");
  await loadPublicStats(true);
  await renderProductionAdmin();
}
function renderReportsList(items) {
  const list = $("adminReportsList");
  const badge = $("adminReportsBadge");
  if (badge) {
    badge.hidden = !items.length;
    badge.textContent = items.length ? String(items.length) : "";
  }
  if (!list) return;
  if (!items.length) { list.innerHTML = '<div class="empty">Ochiq xabarlar yo‘q. 🎉</div>'; return; }
  list.innerHTML = items.map(r => `
    ${r.pair ? pairCard(r.pair) : '<div class="empty">(juftlik topilmadi)</div>'}
    <div class="admin-act report-act" data-report-id="${r.id}">
      <p class="hint">Xabar: ${esc(r.reason)} — ${esc(r.reporter_name || "Foydalanuvchi")} · ${esc(r.created_at ? String(r.created_at).slice(0, 16).replace("T", " ") : "")}</p>
      ${(r.suggested_zh || r.suggested_uz) ? `<p class="hint">Tuzatish taklifi:<br>${r.suggested_zh ? `ZH: ${esc(r.suggested_zh)}<br>` : ""}${r.suggested_uz ? `UZ: ${esc(r.suggested_uz)}` : ""}</p>` : ""}
      ${(r.suggested_zh || r.suggested_uz) ? `<button type="button" class="btn-primary small report-apply">Tuzatishni qo'llash</button>` : ""}
      <button type="button" class="approve report-resolve">✓ Yechilgan</button>
      <button type="button" class="reject report-dismiss">E’tiborsiz qoldirish</button>
      ${r.pair ? `<button type="button" class="btn-ghost small report-retract" data-pair="${r.pair.id}">Juftlikni rad etish</button>` : ""}
    </div>`).join("");
  list.querySelectorAll(".report-act").forEach(box => {
    const reportId = Number(box.dataset.reportId);
    const act = async (status) => {
      box.querySelectorAll("button").forEach(b => { b.disabled = true; });
      try {
        await apiRequest(`/api/admin/reports/${reportId}`, { method: "PATCH", body: { status } });
        await renderProductionAdmin();
      } catch (e) {
        toast(`Bajarilmadi: ${e.message}`, "err");
        box.querySelectorAll("button").forEach(b => { b.disabled = false; });
      }
    };
    box.querySelector(".report-apply")?.addEventListener("click", async () => {
      if (!window.confirm("Tuzatish korpusdagi juftlikka qo'llanadi. Davom etasizmi?")) return;
      box.querySelectorAll("button").forEach(b => { b.disabled = true; });
      try {
        await apiRequest(`/api/admin/reports/${reportId}`, { method: "PATCH", body: { status: "resolved", apply_suggestion: true } });
        apiRows = null; apiSearchKey = "";
        await loadPublicStats(true);
        await renderProductionAdmin();
        toast("Tuzatish korpusga qo'llandi.", "ok");
      } catch (e) {
        toast(`Qo'llab bo'lmadi: ${e.message}`, "err");
        box.querySelectorAll("button").forEach(b => { b.disabled = false; });
      }
    });
    box.querySelector(".report-resolve")?.addEventListener("click", () => act("resolved"));
    box.querySelector(".report-dismiss")?.addEventListener("click", () => act("dismissed"));
    box.querySelector(".report-retract")?.addEventListener("click", async () => {
      const pairId = Number(box.querySelector(".report-retract").dataset.pair);
      const report = items.find(x => x.id === reportId);
      const reason = window.prompt("Rad etish sababi:", report?.reason || "")?.trim();
      if (!reason) return;
      try {
        await apiRequest(`/api/admin/pairs/${pairId}/reject`, { method: "POST", body: { reject_reason: reason } });
        await apiRequest(`/api/admin/reports/${reportId}`, { method: "PATCH", body: { status: "resolved" } });
        apiRows = null; apiSearchKey = "";
        await loadPublicStats(true);
        await renderProductionAdmin();
        toast("Juftlik rad etildi, xabar yechildi deb belgilandi.", "ok");
      } catch (e) {
        toast(`Bajarilmadi: ${e.message}`, "err");
      }
    });
  });
}
async function actProductionAdmin(id, action, reason = "", boxEl = null, opts = {}) {
  const box = boxEl || document.querySelector(`.admin-act[data-id="${id}"]`);
  box?.querySelectorAll("button").forEach(button => { button.disabled = true; });
  try {
    await apiRequest(`/api/admin/pairs/${id}/${action}`, {
      method: "POST",
      ...(action === "reject" ? { body: { reject_reason: reason } } : {}),
    });
    const text = action === "approve" ? "Tasdiqlandi — juftlik qidiruvga qo‘shildi." : "Juftlik rad etildi yoki korpusdan olindi.";
    setMsg("spAdminMsg", text, "ok");
    toast(text, "ok");
    apiRows = null; apiSearchKey = "";
    if (currentView === "search") render();
    if (!opts.skipRefresh) {
      await loadPublicStats(true);
      await renderProductionAdmin();
    }
    setMsg("spAdminMsg", text, "ok");
    return true;
  } catch (error) {
    setMsg("spAdminMsg", `Amal bajarilmadi: ${error.message}`, "err");
    toast(`Amal bajarilmadi: ${error.message}`, "err");
    box?.querySelectorAll("button").forEach(button => { button.disabled = false; });
    return false;
  }
}
async function actLocalAdmin(id, action, reason) {
  const r = await fetch("/api/admin/" + action, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pending_id: id, reject_reason: reason }),
  }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r?.ok) { setMsg("spAdminMsg", "Xato: " + (d.error || "server javob bermadi"), "err"); return; }
  setMsg("spAdminMsg", action === "approve" ? "Tasdiqlandi — gap korpusga qo‘shildi." : "Rad etildi.", "ok");
  await loadData(true);
  renderAdmin(); renderMine();
}
async function actAdmin(id, status, reason) {
  const { error } = await supabaseClient.from("pairs").update({
    status, reject_reason: status === "rejected" ? reason : null,
    reviewed_by: currentUser.id, reviewed_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) { setMsg("spAdminMsg", "Xato: " + error.message, "err"); return; }
  setMsg("spAdminMsg", status === "approved" ? "Tasdiqlandi — gap korpusga qo‘shildi." : "Rad etildi.", "ok");
  await loadData(true);
  renderAdmin(); renderMine();
}

/* ---------------- add pair (+ live preview) ---------------- */
function updatePreview() {
  const pane = $("pairPreview");
  if (!pane) return;
  const zh = $("fZh").value.trim();
  if (!zh && !$("fUz").value.trim()) {
    pane.innerHTML = '<p class="hint">Gap yozishni boshlasangiz, bu yerda juftlikning ko‘rinishi chiqadi.</p>';
    return;
  }
  const hasHan = /[\u4e00-\u9fff]/.test(zh);
  pane.innerHTML = pairCard({
    zh: zh || "…", uz: $("fUz").value.trim() || "…",
    pinyin: $("fPin").value.trim(),
    hsk: $("fHsk").value ? +$("fHsk").value : null,
    source: $("fSource").value.trim() || "—", status: "pending",
  }) + (zh && !hasHan ? '<p class="form-msg err">Xitoycha gapda iyeroglif topilmadi.</p>' : "");
}
async function submitPair(e) {
  e.preventDefault();
  const zh = $("fZh").value.trim(), uz = $("fUz").value.trim();
  const pin = $("fPin").value.trim(), src = $("fSource").value.trim();
  const hskVal = $("fHsk").value ? +$("fHsk").value : null;
  if (!/[\u4e00-\u9fff]/.test(zh)) { setMsg("fMsg", "Xitoycha gapda iyeroglif topilmadi.", "err"); return; }
  if (!uz) { setMsg("fMsg", "O‘zbekcha tarjima majburiy.", "err"); return; }
  if (!src) { setMsg("fMsg", "Manba majburiy.", "err"); return; }
  const normKey = s => (s || "").replace(/[\s，。？！、；：,.?!;:]/g, "");
  if (!productionApi && DATA.some(r => normKey(r.zh) === normKey(zh))) {
    setMsg("fMsg", "Bunday gap korpusda allaqachon bor.", "err");
    toast("Bunday gap korpusda allaqachon bor.", "err");
    return;
  }
  const zh_seg = segmentZh(zh);
  const btn = $("fSubmit");
  btn.disabled = true;
  try {
    if (productionApi && !currentUser) { showView("login"); return; }
    if (productionApi && currentUser) {
      await apiRequest("/api/pairs", {
        method: "POST",
        body: { zh, uz, pinyin: pin, hsk: hskVal, source: src, license: "CC BY 4.0" },
      });
      setMsg("fMsg", "Yuborildi. Hissa kutilayotganlar safiga qo‘shildi; holatini “Mening hissalarim”da kuzating.", "ok");
      toast("Hissa yuborildi — admin tekshiruvida.", "ok");
      $("addForm").reset();
      updatePreview();
      minePage = 1;
      profileCountsLoadedFor = "";
      loadPublicStats(true);
      renderMine();
      return;
    }
    if (supabaseClient && currentUser) {
      // No zh_seg/target_word/audio_url: the hardened insert policy requires
      // them NULL (the API recomputes segmentation server-side; the direct
      // fallback leaves them for the admin/API path to fill).
      const { error } = await supabaseClient.from("pairs").insert({
        zh, pinyin: pin, uz, hsk: hskVal, source: src,
        license: "CC BY 4.0", status: "pending", submitted_by: currentUser.id,
      });
      if (error) throw new Error(error.code === "23505"
        ? "Bunday gap navbatda yoki korpusda allaqachon bor." : error.message);
      setMsg("fMsg", "Yuborildi! Admin tekshiruvidan keyin korpusga qo‘shiladi. Holatni “Mening hissalarim”da ko‘ring.", "ok");
      toast("Hissa yuborildi — admin tekshiruvida.", "ok");
      $("addForm").reset();
      updatePreview();
      renderMine();
      return;
    }
    if (supabaseClient && !currentUser) { showView("login"); return; }
    const resp = await fetch("/api/pairs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text_x: zh, text_y: uz, pinyin: pin, source: src }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 409) { setMsg("fMsg", data.error || "Bunday gap allaqachon bor.", "err"); toast(data.error || "Bunday gap allaqachon bor.", "err"); return; }
    if (resp.status === 401) { setMsg("fMsg", data.error || "Avval tizimga kiring.", "err"); showView("login"); return; }
    if (!resp.ok || !data.ok) throw new Error(data.error || "Server xatosi");
    if (data.status === "pending") {
      setMsg("fMsg", "Yuborildi! Yozuv admin tekshiruviga o‘tdi (pending). Admin tasdiqlagach korpusga qo‘shiladi.", "ok");
    } else if (data.record) {
      DATA.push(data.record);
      setMsg("fMsg", "Qo‘shildi.", "ok");
      renderStats();
    }
    $("addForm").reset();
    updatePreview();
    page = 0; render();
  } catch (err) {
    if (productionApi || supabaseClient || localApi) {
      const message = err.status === 401
        ? "Sessiya tugagan. Qayta kiring va yuborishni takrorlang."
        : err.message || "Server xatosi. Qayta urinib ko‘ring.";
      setMsg("fMsg", message, "err");
      toast(message, "err");
      if (err.status === 401) showView("login");
      return;
    }
    const saved = localAdditions();
    saved.push({ text_x: zh, text_y: uz, source: src, pinyin: pin, hsk: hskVal });
    try { localStorage.setItem(LS_KEY, JSON.stringify(saved)); } catch {}
    DATA.push({
      id: DATA.length + 1, uid: "local-" + saved.length, zh, zh_seg, pinyin: pin, uz,
      hsk: hskVal, source: src, license: "Foydalanuvchi hissasi (brauzerda)",
      checked: false, audio: null, target_word: "", local_pending: true,
    });
    setMsg("fMsg", "Server API topilmadi — yozuv faqat shu brauzerda qoldi va admin uni ko‘rmaydi. "
      + "Admin paneliga tushishi uchun lokal server (scripts/server.py) orqali yuboring.", "err");
    $("addForm").reset();
    updatePreview();
    page = 0; render();
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- auth ---------------- */
function uzError(msg) {
  const m = String(msg || "");
  if (/invalid api key/i.test(m)) return "Sayt konfiguratsiyasi xatosi (API kalit). Administratorga murojaat qiling.";
  if (/invalid login credentials/i.test(m)) return "Email yoki parol noto‘g‘ri.";
  if (/already registered/i.test(m)) return "Bu email allaqachon ro‘yxatdan o‘tgan. Kirishni sinab ko‘ring.";
  if (/at least|password/i.test(m) && /8|characters|length/i.test(m)) return "Parol kamida 8 belgi bo‘lsin.";
  if (/email.*confirm/i.test(m)) return "Tasdiqlash xabari emailingizga yuborildi — havolani bosing.";
  return m;
}
async function fetchProfile(user) {
  if (!supabaseClient || !user) return null;
  try {
    const { data } = await supabaseClient.from("profiles").select("*").eq("id", user.id).single();
    return data || null;
  } catch { return null; }
}
function fillProfile() {
  const emailEl = $("pfEmail");
  if (!emailEl) return;
  if (!currentUser) {
    emailEl.textContent = SUPA_ON || localApi || productionApi ? "Kirishdan keyin ko‘rinadi" : "Demo rejim (hisob yo‘q)";
    $("pfContrib").textContent = "";
    return;
  }
  emailEl.textContent = currentUser.email || "—";
  $("pfName").value = profile?.name || currentUser.name || "";
  $("pfOcc").value = profile?.occupation || currentUser.occupation || "";
  const meta = $("pfMeta");
  if (meta) {
    const parts = [];
    if (profile?.role) parts.push(profile.role === "admin" ? "Administrator" : "Foydalanuvchi");
    if (profile?.created_at) parts.push("ro‘yxat: " + String(profile.created_at).slice(0, 10));
    meta.innerHTML = `Email: <strong id="pfEmail">${esc(currentUser.email || "—")}</strong>`
      + (parts.length ? " · " + esc(parts.join(" · ")) : "");
  }
  if (supabaseClient && currentUser.id && profileCountsLoadedFor !== currentUser.id) {
    profileCountsLoadedFor = currentUser.id;
    loadProfileCounts(currentUser.id);
  }
}
async function loadProfileCounts(userId) {
  const el = $("pfContrib");
  if (!el || !supabaseClient) return;
  try {
    const base = () => supabaseClient.from("pairs").select("id", { count: "exact", head: true }).eq("submitted_by", userId);
    const [all, approved, pending, rejected] = await Promise.all([
      base(), base().eq("status", "approved"), base().eq("status", "pending"), base().eq("status", "rejected"),
    ]);
    const c = r => r && r.count != null ? r.count : 0;
    el.textContent = `Hissalarim: jami ${c(all)} · tasdiqlangan ${c(approved)} · kutilmoqda ${c(pending)} · rad etilgan ${c(rejected)}`;
  } catch { /* counts are supplementary */ }
}
async function logout() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  else if (localApi) await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  else localStorage.removeItem(LS_SESSION);
  currentUser = null; profile = null; dataLoaded = false; DATA = [];
  profileCountsLoadedFor = "";
  apiRows = null; apiSearchKey = ""; publicStats = null;
  minePage = 1;
  setSessionUI();
  showView(AUTH_ON() ? "home" : "search");
  if (!AUTH_ON()) loadData(true);
}
$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("liEmail").value.trim().toLowerCase(), password = $("liPass").value;
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
    if (error) { setMsg("liMsg", uzError(error.message), "err"); toast(uzError(error.message), "err"); }
    return;
  }
  if (productionApi) { setMsg("liMsg", "Kirish uchun Supabase konfiguratsiyasi kerak.", "err"); return; }
  if (localApi) {
    const r = await fetch("/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setMsg("liMsg", d.error || "Serverga ulanib bo‘lmadi", "err"); return; }
    currentUser = d.user; profile = null;
    setSessionUI(); fillProfile();
    await loadData(); postAuthView(); renderMine();
    return;
  }
  const user = demoUsers().find(u => u.email === email);
  if (!user || user.hash !== await sha256(user.salt + password)) {
    setMsg("liMsg", "Email yoki parol noto‘g‘ri. Demo rejimda avval ro‘yxatdan o‘ting.", "err");
    return;
  }
  localStorage.setItem(LS_SESSION, email);
  currentUser = { email: user.email, name: user.name, occupation: user.occupation, role: user.role || "user" };
  setSessionUI(); fillProfile(); postAuthView(); renderMine();
});
$("forgotBtn").addEventListener("click", async () => {
  if (productionApi && !supabaseClient) { setMsg("liMsg", "Parol tiklash uchun Supabase konfiguratsiyasi kerak.", "err"); return; }
  if (localApi && !supabaseClient) {
    setMsg("liMsg", "Lokal rejimda email yuborilmaydi — parolni sayt egasi (admin) tiklab beradi.", "err");
    return;
  }
  if (!supabaseClient) { setMsg("liMsg", "Demo rejimda parol tiklash yo‘q — hisob faqat shu brauzerda, qayta ro‘yxatdan o‘ting.", "err"); return; }
  const email = $("liEmail").value.trim();
  if (!email) { setMsg("liMsg", "Avval emailingizni yozing.", "err"); return; }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname,
  });
  setMsg("liMsg", error ? uzError(error.message) : "Tiklash havolasi emailingizga yuborildi.", error ? "err" : "ok");
});
$("regForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("rgName").value.trim(), email = $("rgEmail").value.trim().toLowerCase();
  const occupation = $("rgOcc").value || null;
  const p1 = $("rgPass").value, p2 = $("rgPass2").value;

  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setMsg("rgMsg", "Ism va to‘g‘ri email yozing.", "err"); return; }
  if (p1.length < 8) { setMsg("rgMsg", "Parol kamida 8 belgi bo‘lsin.", "err"); return; }
  if (p1 !== p2) { setMsg("rgMsg", "Parollar mos kelmadi.", "err"); return; }
  if (supabaseClient) {
    const { data, error } = await supabaseClient.auth.signUp({
      email, password: p1,
      options: {
        data: { name, occupation },
        emailRedirectTo: window.location.origin + window.location.pathname,
      },
    });
    if (error) { setMsg("rgMsg", uzError(error.message), "err"); return; }
    setMsg("rgMsg", data.session
      ? "Ro‘yxatdan o‘tdingiz va kirdingiz."
      : "Tasdiqlash xabari emailingizga yuborildi — havolani bosib kirishni yakunlang.", "ok");
    if (data.session) bigNotice("Ro‘yxatdan o‘tdingiz va kirdingiz.", "", "ok");
    else bigNotice("Tasdiqlash xabari emailingizga yuborildi", "Pochtangizni oching va havolani bosing. Keyin shu yerdan kirishingiz mumkin. Xat kelmasa, spam papkasini tekshiring.", "ok");
    return;
  }
  if (productionApi) { setMsg("rgMsg", "Ro‘yxatdan o‘tish uchun Supabase konfiguratsiyasi kerak.", "err"); return; }
  if (localApi) {
    const r = await fetch("/api/auth/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password: p1, occupation }),
    }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setMsg("rgMsg", d.error || "Serverga ulanib bo‘lmadi", "err"); return; }
    currentUser = d.user; profile = null;
    setMsg("rgMsg", "Ro‘yxatdan o‘tdingiz va kirdingiz.", "ok");
    setSessionUI(); fillProfile();
    await loadData(); postAuthView(); renderMine();
    return;
  }
  const users = demoUsers();
  if (users.some(u => u.email === email)) {
    setMsg("rgMsg", "Bu email allaqachon ro‘yxatdan o‘tgan (demo rejim). Kirishni sinab ko‘ring.", "err");
    return;
  }
  const salt = Date.now().toString(36) + Math.random().toString(36).slice(2);
  users.push({ name, email, occupation, role: "user", salt, hash: await sha256(salt + p1) });
  saveDemoUsers(users);
  localStorage.setItem(LS_SESSION, email);
  currentUser = { email, name, occupation, role: "user" };
  setMsg("rgMsg", "Ro‘yxatdan o‘tdingiz (demo rejim: hisob faqat shu brauzerda).", "ok");
  setSessionUI(); fillProfile(); postAuthView(); renderMine();
});
$("resetForm").addEventListener("submit", async e => {
  e.preventDefault();
  const p1 = $("rsPass").value, p2 = $("rsPass2").value;
  if (p1.length < 8) { setMsg("rsMsg", "Parol kamida 8 belgi bo‘lsin.", "err"); return; }
  if (p1 !== p2) { setMsg("rsMsg", "Parollar mos kelmadi.", "err"); return; }
  const { error } = await supabaseClient.auth.updateUser({ password: p1 });
  setMsg("rsMsg", error ? uzError(error.message) : "Parol yangilandi.", error ? "err" : "ok");
  if (!error) { toast("Parol yangilandi.", "ok"); setTimeout(() => showView("search"), 600); }
});
$("profileForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!currentUser) { setMsg("pfMsg", "Avval tizimga kiring.", "err"); return; }
  const name = $("pfName").value.trim(), occupation = $("pfOcc").value || null;
  if (productionApi) {
    try {
      const response = await apiRequest("/api/auth/profile", { method: "PATCH", body: { name, occupation } });
      profile = response.profile || { ...profile, name, occupation };
    } catch (error) {
      setMsg("pfMsg", `Profilni saqlab bo‘lmadi: ${error.message}`, "err");
      return;
    }
  } else if (supabaseClient) {
    const { error } = await supabaseClient.from("profiles").update({ name, occupation }).eq("id", currentUser.id);
    if (error) { setMsg("pfMsg", "Xato: " + error.message, "err"); return; }
    profile = { ...profile, name, occupation };
  } else if (localApi) {
    const r = await fetch("/api/auth/profile", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, occupation }),
    }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    if (!r?.ok) { setMsg("pfMsg", d.error || "Serverga ulanib bo‘lmadi", "err"); return; }
    currentUser = d.user;
  } else {
    const users = demoUsers();
    const rec = users.find(u => u.email === currentUser.email);
    if (rec) { rec.name = name; rec.occupation = occupation; saveDemoUsers(users); }
    currentUser = { ...currentUser, name, occupation };
  }
  setSessionUI();
  setMsg("pfMsg", "Profil yangilandi.", "ok");
  toast("Profil yangilandi.", "ok");
});
$("pfChangePass").addEventListener("click", async () => {
  if (!currentUser) { setMsg("pfMsg", "Avval tizimga kiring.", "err"); return; }
  const p1 = $("pfPass").value, p2 = $("pfPass2").value;
  if (p1.length < 8) { setMsg("pfMsg", "Parol kamida 8 belgi bo‘lsin.", "err"); return; }
  if (p1 !== p2) { setMsg("pfMsg", "Parollar mos kelmadi.", "err"); return; }
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.updateUser({ password: p1 });
    setMsg("pfMsg", error ? uzError(error.message) : "Parol o‘zgartirildi.", error ? "err" : "ok");
    if (!error) toast("Parol o‘zgartirildi.", "ok");
    return;
  }
  if (localApi) {
    const r = await fetch("/api/auth/password", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: p1 }),
    }).catch(() => null);
    const d = r ? await r.json().catch(() => ({})) : {};
    setMsg("pfMsg", !r?.ok ? (d.error || "Serverga ulanib bo‘lmadi") : "Parol o‘zgartirildi.", r?.ok ? "ok" : "err");
    return;
  }
  const users = demoUsers();
  const rec = users.find(u => u.email === currentUser.email);
  if (rec) { rec.salt = Date.now().toString(36) + Math.random().toString(36).slice(2); rec.hash = await sha256(rec.salt + p1); saveDemoUsers(users); }
  setMsg("pfMsg", "Parol o‘zgartirildi (demo rejim).", "ok");
});
$("logoutBtn").addEventListener("click", logout);
$("pfLogout").addEventListener("click", logout);

/* ---------------- downloads ---------------- */
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function tsvCell(s) { return String(s ?? "").replace(/[\t\r\n]+/g, " "); }
async function exportRows() {
  if (!productionApi) return DATA;
  const first = await apiRequest("/api/pairs?page=1&limit=100");
  const all = first.data || [];
  const totalPages = Math.max(1, Number(first.pagination?.total_pages) || 1);
  for (let start = 2; start <= totalPages; start += 5) {
    const end = Math.min(totalPages, start + 4);
    const pages = await Promise.all(Array.from({ length: end - start + 1 }, (_, index) =>
      apiRequest(`/api/pairs?page=${start + index}&limit=100`)));
    pages.forEach(response => all.push(...(response.data || [])));
    setMsg("downloadMsg", `Gaplar olinmoqda:${all.length.toLocaleString()} / ${Number(first.pagination?.total || 0).toLocaleString()}`);
  }
  return all;
}
/* XML escaping for TMX: esc() (HTML) would emit &nbsp; etc., which are not
 * valid XML entities and produce malformed TMX. Proper XML escaping here:
 * control characters invalid in XML 1.0 are removed, NBSP stays a raw char. */
function xmlEsc(s) {
  return String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function buildTmx(rows) {
  const tus = rows.map(r =>
    `<tu tuid="${xmlEsc(r.id ?? "")}"><tuv xml:lang="zh-CN"><seg>${xmlEsc(r.zh)}</seg></tuv><tuv xml:lang="uz"><seg>${xmlEsc(r.uz)}</seg></tuv></tu>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4"><header creationtool="uz-zh-corpus" segtype="sentence" adminlang="uz" srclang="zh-CN" o-tmf="x" datatype="x" /><body>${tus}</body></tmx>`;
}
async function runExport(button, format) {
  const exportBtns = ["dlJson", "dlTsv", "dlTmx"].map(id => $(id)).filter(Boolean);
  exportBtns.forEach(b => { b.disabled = true; });
  setMsg("downloadMsg", "Yuklab olish uchun gaplar olinmoqda…");
  try {
    const rows = await exportRows();
    if (format === "json") {
      download("corpus.json", JSON.stringify(rows, null, 2), "application/json;charset=utf-8");
    } else if (format === "tsv") {
      const lines = ["id\tzh\tuz\tpinyin\thsk\tsource\tlicense\tstatus\tchecked"];
      for (const r of rows) lines.push([r.id, r.zh, r.uz, r.pinyin, r.hsk ?? "",
        r.source, r.license, r.status || "approved", r.checked ? "ha" : "yo‘q"].map(tsvCell).join("\t"));
      download("corpus.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
    } else {
      download("corpus.tmx", buildTmx(rows), "text/xml;charset=utf-8");
    }
    setMsg("downloadMsg", `${rows.length.toLocaleString()} ta gap tayyor.`, "ok");
    toast(`${rows.length.toLocaleString()} ta gap yuklab olishga tayyor.`, "ok");
  } catch (error) {
    setMsg("downloadMsg", `Yuklab olish bajarilmadi: ${error.message}`, "err");
    toast(`Yuklab olish bajarilmadi: ${error.message}`, "err");
  } finally {
    exportBtns.forEach(b => { b.disabled = false; });
  }
}
$("dlJson").addEventListener("click", event => runExport(event.currentTarget, "json"));
$("dlTsv").addEventListener("click", event => runExport(event.currentTarget, "tsv"));
$("dlTmx").addEventListener("click", event => runExport(event.currentTarget, "tmx"));

/* ---------------- wiring ---------------- */
/* Single delegated handler for every .play button (search results, mine,
 * admin lists, add-form preview, hero example). */
document.addEventListener("click", e => {
  const favBtn = e.target.closest?.("[data-fav-toggle]");
  if (favBtn) {
    toggleFavorite(favBtn.dataset.favToggle);
    // one-shot "pop" on user click only (paintFavStates re-renders must stay still)
    favBtn.classList.remove("pop"); void favBtn.offsetWidth; favBtn.classList.add("pop");
    return;
  }
  const favRemove = e.target.closest?.("[data-fav-remove]");
  if (favRemove) { toggleFavorite(favRemove.dataset.favRemove); return; }
  const repBtn = e.target.closest?.("[data-report]");
  if (repBtn) { reportPair(repBtn.dataset.report); return; }
  if (e.target.closest?.("#bulkApproveBtn")) { bulkAct("approve"); return; }
  if (e.target.closest?.("#bulkRejectBtn")) { bulkAct("reject"); return; }
  const btn = e.target.closest?.(".play, [data-slow]");
  if (btn) playAudio(btn);
});
document.addEventListener("change", e => {
  const collSel = e.target.closest?.("[data-fav-coll]");
  if (collSel) {
    const rec = favByKey.get(collSel.dataset.favColl);
    if (!rec) return;
    rec.collection = collSel.value;
    favSaveLocal();
    if (favMode === "api" && rec.fav_id != null && rec.pair_id != null) {
      const oldId = rec.fav_id;
      apiRequest("/api/favorites", { method: "POST", body: { pair_id: rec.pair_id, collection: rec.collection || undefined } })
        .then(r => { if (r.favorite) rec.fav_id = r.favorite.id; favSaveLocal(); return apiRequest(`/api/favorites?id=${oldId}`, { method: "DELETE" }); })
        .catch(() => { /* best-effort sync; local state already updated */ });
    }
    toast(rec.collection ? `“${rec.collection}” to‘plamiga ko‘chirildi` : "Umumiy to‘plamga ko‘chirildi");
  }
  if (e.target.id === "favCollection") renderFavorites();
  if (e.target.classList?.contains("bulk-check-in")) updateBulkBar();
});
$("favNewCollection")?.addEventListener("click", async () => {
  const name = window.prompt("Yangi to'plam nomi:");
  if (name == null) return;
  const clean = name.trim();
  if (!clean) { toast("Nom yozing.", "err"); return; }
  if (!favCollections.includes(clean)) favCollections.push(clean);
  favSaveLocal();
  if (favMode === "api") {
    try { await apiRequest("/api/collections", { method: "POST", body: { name: clean } }); }
    catch { /* local list already updated */ }
  }
  renderFavorites();
  toast(`“${clean}” to‘plami yaratildi`, "ok");
});
const tabsNav = $("appTabs");
if (tabsNav) tabsNav.setAttribute("role", "tablist");
document.querySelectorAll(".tabs button").forEach(btn => {
  btn.setAttribute("role", "tab");
  btn.addEventListener("click", () => showView(btn.dataset.view));
});
document.querySelectorAll("[data-goto]").forEach(btn => btn.addEventListener("click", () => showView(btn.dataset.goto)));
tabsNav?.addEventListener("keydown", e => {
  if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
  const tabs = [...document.querySelectorAll(".tabs button:not([hidden])")];
  const idx = tabs.indexOf(document.activeElement);
  if (idx < 0) return;
  e.preventDefault();
  const next = e.key === "Home" ? tabs[0] : e.key === "End" ? tabs[tabs.length - 1]
    : tabs[(idx + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
  next?.focus(); next?.click();
});
document.querySelectorAll("[data-goto]").forEach(el => el.addEventListener("click", () => {
  showView(el.dataset.goto);
  if (el.dataset.goto === "search") setTimeout(() => els.q.focus(), 50);
}));
let searchDebounce;
els.q.addEventListener("input", () => {
  page = 0;
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(render, 250);
});
els.q.addEventListener("change", () => { page = 0; render(); });
/* Grammar pattern chips: fill the search box and run it. */
document.querySelectorAll("[data-gq]").forEach(btn => {
  btn.addEventListener("click", () => {
    els.q.value = btn.dataset.gq;
    page = 0;
    showView("search");
    render();
  });
});
for (const el of [els.level, els.lesson]) {
  el.addEventListener("input", () => { page = 0; render(); });
  el.addEventListener("change", () => { page = 0; render(); });
}
for (const el of [els.direction, els.whole, els.onlyChecked]) {
  el.addEventListener("change", () => { page = 0; render(); });
}
els.showPinyin.addEventListener("change", render);
els.kwic?.addEventListener("change", render);
els.syntax?.addEventListener("change", render);
$("clearSearch")?.addEventListener("click", resetSearch);
/* Sticky search controls: the full panel stays pinned under the
 * (shrinking) header while scrolling results, on every viewport. */
const controlsEl = document.querySelector("#view-search .controls");
let controlsTop = 0, controlsTicking = false;
function syncControlsSticky() {
  if (!controlsEl) return;
  const headerH = document.querySelector(".site-header")?.offsetHeight || 0;
  document.documentElement.style.setProperty("--controls-top", `${headerH + 8}px`);
  const rect = controlsEl.getBoundingClientRect();
  // Only measure in natural flow (below the pinned position) — measuring a
  // pinned element would make the threshold grow with scroll.
  if (rect.height > 0 && rect.top > headerH + 16) {
    controlsTop = rect.top + window.scrollY;
  }
  const stuck = rect.height > 0 && window.scrollY > controlsTop - headerH - 8;
  controlsEl.classList.toggle("is-stuck", stuck);
}
function queueControlsSync() {
  if (controlsTicking) return;
  controlsTicking = true;
  requestAnimationFrame(() => { syncControlsSticky(); controlsTicking = false; });
}
window.addEventListener("scroll", queueControlsSync, { passive: true });
window.addEventListener("resize", queueControlsSync);
window.addEventListener("load", queueControlsSync);
syncControlsSticky();
els.prev.addEventListener("click", () => { page--; render(); window.scrollTo({ top: 0 }); });
els.next.addEventListener("click", () => { page++; render(); window.scrollTo({ top: 0 }); });
$("minePrev").addEventListener("click", () => { minePage = Math.max(1, minePage - 1); renderMine(); });
$("mineNext").addEventListener("click", () => { minePage++; renderMine(); });
$("adminPrev").addEventListener("click", () => { adminPage = Math.max(1, adminPage - 1); renderAdmin(); });
$("adminNext").addEventListener("click", () => { adminPage++; renderAdmin(); });
$("pairsPrev").addEventListener("click", () => { pairsPage = Math.max(1, pairsPage - 1); renderAdmin(); });
$("pairsNext").addEventListener("click", () => { pairsPage++; renderAdmin(); });
$("usersPrev").addEventListener("click", () => { usersPage = Math.max(1, usersPage - 1); renderAdmin(); });
$("usersNext").addEventListener("click", () => { usersPage++; renderAdmin(); });
document.querySelectorAll("[data-admin-view]").forEach(button => button.addEventListener("click", () => {
  adminSection = button.dataset.adminView;
  if (adminSection === "queue") adminPage = 1;
  if (adminSection === "pairs") pairsPage = 1;
  if (adminSection === "users") usersPage = 1;
  renderAdmin();
}));
$("adminStatus").addEventListener("change", () => { pairsPage = 1; renderAdmin(); });
$("adminHsk")?.addEventListener("change", () => { pairsPage = 1; renderAdmin(); });
$("statFilterHsk")?.addEventListener("change", e => {
  statsFilter.hsk = e.target.value;
  publicStats = null;
  if (productionApi) loadPublicStats(true); else renderStats();
});
let adminSearchDebounce;
$("adminQuery").addEventListener("input", () => {
  pairsPage = 1;
  clearTimeout(adminSearchDebounce);
  adminSearchDebounce = setTimeout(() => {
    if (adminSection === "pairs") renderAdmin();
  }, 250);
});
$("addForm").addEventListener("submit", submitPair);
for (const id of ["fZh", "fPin", "fUz", "fHsk", "fSource"]) {
  $(id)?.addEventListener("input", updatePreview);
  $(id)?.addEventListener("change", updatePreview);
}
$("exampleCard")?.addEventListener("click", () => {
  els.q.value = "学生";
  els.whole.checked = true;
  els.onlyChecked.checked = false;
  page = 0;
  showView("search");
  render();
  document.querySelector(".controls")?.scrollIntoView({ behavior: "smooth" });
});

/* ---------------- learn: HSK o'rganish (SRS + diktant + test) ----------------
 * Vocabulary decks are built from corpus rows (target_word, else zh_seg
 * tokens). Repetition uses a simplified SM-2 stored per-word in localStorage
 * (works for guests and logged-in users alike on this device; server sync is
 * a future step). Production decks are fetched once per level from the
 * public /api/pairs endpoint and cached in localStorage. */
const SRS_KEY = "corpus_srs_v1", DECK_CACHE_KEY = "corpus_deck_v3", LEARN_DAYS_KEY = "corpus_learn_days";
let learnLevel = 1, learnMode = "flash";
let learnDeck = null, learnQueue = [], learnQueueLevel = 0, learnIdx = 0, learnSessionDone = 0;
let learnFlipped = false, learnTest = null, learnDict = null, learnBuilding = false;
let learnGradedIdx = -1; // card index already graded in this session (mode-switch safe)
const learnDeckCache = {};

function srsLoad() { try { return JSON.parse(localStorage.getItem(SRS_KEY) || "{}"); } catch { return {}; } }
function srsSave(s) { try { localStorage.setItem(SRS_KEY, JSON.stringify(s)); } catch { /* storage full/blocked */ } }
function learnDaysTouch() {
  try {
    const d = new Date().toISOString().slice(0, 10);
    const arr = JSON.parse(localStorage.getItem(LEARN_DAYS_KEY) || "[]");
    if (!arr.includes(d)) {
      arr.push(d); arr.sort();
      localStorage.setItem(LEARN_DAYS_KEY, JSON.stringify(arr.slice(-365)));
    }
  } catch { /* ignore */ }
}
function learnStreak() {
  try {
    const arr = JSON.parse(localStorage.getItem(LEARN_DAYS_KEY) || "[]");
    const fmt = x => x.toISOString().slice(0, 10);
    const d = new Date();
    if (!arr.includes(fmt(d))) { d.setDate(d.getDate() - 1); if (!arr.includes(fmt(d))) return 0; }
    let streak = 0;
    while (arr.includes(fmt(d))) { streak++; d.setDate(d.getDate() - 1); }
    return streak;
  } catch { return 0; }
}
/* Simplified SM-2. grade: 1 = again, 3 = hard, 4 = good, 5 = easy. */
function srsGrade(word, grade) {
  const s = srsLoad();
  const rec = s[word] && typeof s[word] === "object" ? s[word] : { ease: 2.5, interval: 0, reps: 0, due: Date.now() };
  if (grade < 3) {
    rec.reps = 0;
    rec.interval = 0;
    rec.ease = Math.max(1.3, rec.ease - 0.2);
    rec.due = Date.now() + 10 * 60 * 1000;
  } else {
    rec.reps += 1;
    rec.interval = rec.reps === 1 ? 1 : rec.reps === 2 ? 6 : Math.max(1, Math.round(rec.interval * rec.ease));
    if (grade === 3) rec.interval = Math.max(1, Math.round(rec.interval * 0.6));
    rec.ease = Math.min(2.8, Math.max(1.3, rec.ease + (0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02))));
    rec.due = Date.now() + rec.interval * 86400000;
  }
  rec.last = Date.now();
  s[word] = rec;
  srsSave(s);
  learnDaysTouch();
  return rec;
}
async function buildLearnDeck(level) {
  if (learnDeckCache[level]) { learnDeck = learnDeckCache[level]; return learnDeck; }
  try {
    const cached = JSON.parse(localStorage.getItem(DECK_CACHE_KEY) || "{}");
    if (cached[level]?.words?.length && Date.now() - (cached[level].savedAt || 0) < 7 * 24 * 3600 * 1000) {
      learnDeck = { level, words: cached[level].words };
      learnDeckCache[level] = learnDeck;
      return learnDeck;
    }
  } catch { /* build below */ }
  let rows = [];
  if (!productionApi && DATA.length) {
    rows = DATA.filter(r => r.hsk === level);
  } else {
    let pageN = 1, totalPages = 1;
    const body = $("learnBody");
    while (pageN <= totalPages) {
      const res = await apiRequest(`/api/pairs?hsk=${level}&page=${pageN}&limit=100`, { auth: false });
      rows.push(...(res.data || []));
      totalPages = Math.max(1, Number(res.pagination?.total_pages) || 1);
      if (body && pageN % 10 === 0) body.innerHTML = `<div class="empty">HSK ${level} so‘zlari yuklanmoqda… ${rows.length} gap</div>`;
      pageN++;
    }
  }
  const map = new Map();
  for (const r of rows) {
    const toks = r.target_word
      ? [r.target_word]
      : [...new Set((r.zh_seg || "").split(/\s+/).filter(t => t.length >= 2 || wordSet.has(t)))];
    for (const rawW of toks) {
      const w = rawW.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
      if (!w) continue;
      if (!map.has(w)) map.set(w, []);
      const arr = map.get(w);
      if (arr.length < 3) arr.push({
        id: r.id, zh: r.zh || "", zh_seg: r.zh_seg || "", pinyin: r.pinyin || "",
        uz: r.uz || "", audio: rowAudioPath(r), source: r.source || "",
      });
    }
  }
  const words = [...map.entries()].map(([word, examples]) => ({ word, examples }))
    .sort((a, b) => a.word.localeCompare(b.word, "zh"));
  learnDeck = { level, words };
  learnDeckCache[level] = learnDeck;
  if (words.length) { // never cache an empty deck (would stick as "finished")
    try {
      const all = JSON.parse(localStorage.getItem(DECK_CACHE_KEY) || "{}");
      all[level] = { words, savedAt: Date.now() };
      localStorage.setItem(DECK_CACHE_KEY, JSON.stringify(all));
    } catch { /* cache is best-effort */ }
  }
  return learnDeck;
}
function buildLearnQueue() {
  const srs = srsLoad();
  const now = Date.now();
  const words = learnDeck.words.map(w => w.word);
  const due = words.filter(w => srs[w] && srs[w].due <= now).sort((a, b) => srs[a].due - srs[b].due);
  const fresh = words.filter(w => !srs[w]);
  learnQueue = [
    ...due.map(word => ({ word, kind: "Takrorlash" })),
    ...fresh.slice(0, 20).map(word => ({ word, kind: "Yangi" })),
  ];
  learnQueueLevel = learnLevel;
  learnIdx = 0; learnSessionDone = 0; learnFlipped = false; learnTest = null; learnDict = null; learnGradedIdx = -1;
}
function renderLearnStats() {
  const el = $("learnStats");
  if (!el || !learnDeck) return;
  const srs = srsLoad();
  const now = Date.now();
  let due = 0, learned = 0, fresh = 0;
  for (const { word } of learnDeck.words) {
    const r = srs[word];
    if (!r) fresh++;
    else { learned++; if (r.due <= now) due++; }
  }
  el.textContent = `HSK ${learnLevel}: jami ${learnDeck.words.length} so‘z · takrorlash kerak: ${due} · yangi: ${fresh} (kuniga 20) · o‘rganilgan: ${learned} · seriya: ${learnStreak()} kun`;
}
function currentLearnEntry() {
  const q = learnQueue[learnIdx];
  if (!q || !learnDeck) return null;
  return learnDeck.words.find(w => w.word === q.word) || null;
}
function learnProgressHtml() {
  const pct = learnQueue.length ? Math.round(learnIdx / learnQueue.length * 100) : 100;
  return `<div class="learn-progress" aria-hidden="true"><i style="width:${pct}%"></i></div>
    <p class="hint" style="margin:0 0 8px">${Math.min(learnIdx + 1, learnQueue.length)} / ${learnQueue.length} · ${learnSessionDone} bajarildi</p>`;
}
function learnFinishHtml() {
  return `<div class="learn-card"><h3 style="margin:0 0 6px">Mashq yakunlandi</h3>
    <p class="hint">Bugungi sessiyada ${learnSessionDone} ta so‘z ishladingiz. Keyingi takrorlash vaqti har bir so‘z uchun alohida belgilandi.</p>
    <div class="learn-actions">
      <button type="button" class="btn-primary" data-learn-action="restart">Yangi mashq</button>
      <button type="button" class="btn-ghost" data-learn-action="goto-search">Korpusdan qidirish</button>
    </div></div>`;
}
function learnExampleHtml(ex) {
  return `<p class="learn-sentence zh-text">${esc(ex.zh)}</p>
    ${ex.pinyin ? `<p class="pinyin" style="font-size:16px">${esc(ex.pinyin)}</p>` : ""}
    <p style="font-size:17px;margin:8px 0 0">${esc(ex.uz)}</p>
    <div class="learn-actions" style="margin-top:12px">
      <button class="play" type="button" style="margin-left:0" aria-label="Gapni tinglash" data-audio="${escAttr(ex.audio || "")}" data-zh="${escAttr(ex.zh)}">▶ Tinglash</button>
      <button class="btn-ghost small" type="button" data-slow="1" data-idle="Sekin tinglash (0.75×)" data-idle-aria="Gapni sekin tinglash" data-audio="${escAttr(ex.audio || "")}" data-zh="${escAttr(ex.zh)}">Sekin tinglash (0.75×)</button>
    </div>`;
}
/* Floating AI assistant panel (right side). Signed-in users, production mode only. */
const aiChat = { history: [] };
function syncAiChat() {
  const fab = $("aiFab");
  if (!fab) return;
  const show = SUPA_ON && !!currentUser;
  fab.hidden = !show;
  if (!show) closeAiPanel();
}
function openAiPanel() {
  $("aiPanel").hidden = false;
  $("aiFab").setAttribute("aria-expanded", "true");
  setTimeout(() => $("aiInput").focus(), 50);
}
function closeAiPanel() {
  const panel = $("aiPanel");
  if (panel) panel.hidden = true;
  $("aiFab")?.setAttribute("aria-expanded", "false");
}
function aiAddMessage(role, text) {
  const log = $("aiLog");
  const el = document.createElement("div");
  el.className = "ai-msg " + role;
  el.textContent = text;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return el;
}
$("aiFab")?.addEventListener("click", () => {
  // Tucked into the corner: a click brings it back out; otherwise it toggles the panel.
  if ($("aiFab").classList.contains("tucked")) { $("aiFab").classList.remove("tucked"); return; }
  $("aiPanel").hidden ? openAiPanel() : closeAiPanel();
});
$("aiClose")?.addEventListener("click", closeAiPanel);
/* "Burchakka yashirish": the assistant slides to the screen edge and waits, out of the way. */
$("aiTuck")?.addEventListener("click", () => {
  closeAiPanel();
  $("aiFab").classList.add("tucked");
});
document.querySelectorAll("[data-ai-q]").forEach(btn => btn.addEventListener("click", () => {
  $("aiInput").value = btn.dataset.aiQ;
  $("aiForm").requestSubmit();
}));
$("aiForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const input = $("aiInput");
  const q = input.value.trim();
  if (q.length < 3) return;
  input.value = "";
  aiAddMessage("user", q);
  $("aiLog").querySelector(".ai-welcome")?.remove();
  const pending = aiAddMessage("bot pending", "");
  pending.innerHTML = `<span class="ai-typing"><i></i><i></i><i></i></span>`;
  $("aiSend").disabled = true;
  try {
    const { answer } = await apiRequest("/api/grammar/ask", {
      method: "POST",
      body: { question: q, history: aiChat.history },
    });
    pending.className = "ai-msg bot";
    pending.textContent = answer;
    aiChat.history.push({ role: "user", text: q }, { role: "model", text: answer });
    aiChat.history = aiChat.history.slice(-4);
  } catch (error) {
    pending.className = "ai-msg bot err";
    pending.textContent = `Xato: ${error.message}`;
  } finally {
    $("aiSend").disabled = false;
    input.focus();
  }
});
$("aiInput")?.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("aiForm").requestSubmit(); }
});

/* AI grammar question box: signed-in users in production mode only. */
function syncGrammarAsk() {
  const form = $("grammarAskForm");
  if (form) form.hidden = !(SUPA_ON && currentUser);
}
$("grammarAskForm")?.addEventListener("submit", async e => {
  e.preventDefault();
  const q = $("grammarAskText").value.trim();
  const out = $("grammarAskAnswer");
  if (q.length < 3) { out.textContent = "Savol kamida 3 belgidan iborat bo‘lsin."; return; }
  $("grammarAskSend").disabled = true;
  out.textContent = "Javob tayyorlanmoqda…";
  try {
    const { answer } = await apiRequest("/api/grammar/ask", { method: "POST", body: { question: q } });
    out.textContent = answer;
  } catch (error) {
    out.textContent = `Xato: ${error.message}`;
  } finally {
    $("grammarAskSend").disabled = false;
  }
});

/* Grammar mode of the learn section: HSK grammar points, with examples taken from the corpus. */
let grammarData = null, grammarBound = false;
async function loadGrammar() {
  if (!grammarData) grammarData = await fetch("grammar.json").then(r => r.json());
  return grammarData;
}
async function grammarExamples(key) {
  let rows = [];
  if (productionApi) {
    const r = await fetch("/api/pairs?" + new URLSearchParams({ q: key, limit: "3" })).then(x => x.json()).catch(() => null);
    rows = r?.data || [];
  } else if (DATA.length) {
    rows = DATA.filter(x => (x.zh || "").includes(key)).slice(0, 3);
  }
  return rows.map(x => ({ zh: x.zh, pinyin: x.pinyin, uz: x.uz }));
}
async function renderGrammar() {
  const body = $("learnBody");
  if (!body) return;
  // Flashcard progress does not apply to grammar: hide that line here.
  const statsEl = $("learnStats");
  if (statsEl) statsEl.hidden = true;
  const all = await loadGrammar();
  const list = all.filter(g => g.hsk === learnLevel);
  body.innerHTML = `<p class="hint">HSK ${learnLevel} grammatikasi: ${list.length} ta qoida. Qoidani oching: tushuntirish va korpusdan misollar chiqadi.</p>
    <div class="grammar-list">${list.map(g => `
      <details class="grammar-card" data-key="${escAttr(g.q)}">
        <summary><span class="zh-text grammar-pattern">${esc(g.pattern)}</span> <span class="grammar-title">${esc(g.title)}</span></summary>
        <div class="grammar-body">
          <p>${esc(g.explain)}</p>
          <p class="grammar-sample"><span class="zh-text">${esc(g.example)}</span></p>
          <div class="grammar-ex"><span class="hint">Misollar yuklanmoqda…</span></div>
        </div>
      </details>`).join("")}</div>`;
  if (!grammarBound) {
    grammarBound = true;
    // "toggle" does not bubble: listen in the capture phase on the container.
    body.addEventListener("toggle", async e => {
      const d = e.target;
      if (!(d instanceof HTMLDetailsElement) || !d.open || d.dataset.loaded) return;
      d.dataset.loaded = "1";
      const rows = await grammarExamples(d.dataset.key);
      const slot = d.querySelector(".grammar-ex");
      if (!slot) return;
      slot.innerHTML = rows.length
        ? rows.map(x => `<div class="ex"><div class="zh-text">${esc(x.zh)}</div><div class="pinyin">${esc(x.pinyin || "")}</div><div class="uz">${esc(x.uz || "")}</div></div>`).join("")
        : `<span class="hint">Bu naqsh uchun misol topilmadi.</span>`;
    }, true);
  }
}
function renderLearnCard() {
  if (learnMode === "grammar") { renderGrammar(); return; }
  const statsEl = $("learnStats");
  if (statsEl) statsEl.hidden = false;
  const body = $("learnBody");
  if (!body || !learnDeck) return;
  if (learnQueueLevel !== learnLevel) buildLearnQueue();
  if (learnIdx >= learnQueue.length) { body.innerHTML = learnFinishHtml(); return; }
  const q = learnQueue[learnIdx];
  const entry = currentLearnEntry();
  if (!entry) { learnIdx++; renderLearnCard(); return; }
  const ex = entry.examples[0] || { zh: "", uz: "", pinyin: "", audio: "" };
  let inner = learnProgressHtml() + `<div class="learn-card${learnMode === "flash" && learnFlipped ? " flip-in" : ""}">`;
  if (learnMode === "flash") {
    inner += `<span class="tag">HSK ${learnLevel}</span> <span class="tag">${esc(q.kind)}</span>
      <p class="learn-word zh-text">${esc(q.word)}</p>`;
    if (!learnFlipped) {
      inner += `<div class="learn-actions"><button type="button" class="btn-primary" data-learn-action="flip">Tarjima va misolni ko‘rish</button></div>`;
    } else {
      inner += `<div class="learn-back">${entry.examples.slice(0, 2).map(learnExampleHtml).join("")}</div>
        <p class="hint" style="margin-top:14px">Qanchalik yaxshi eslayapsiz?</p>
        <div class="learn-actions">
          <button type="button" class="grade-btn grade-again" data-learn-action="grade" data-grade="1">Yana</button>
          <button type="button" class="grade-btn grade-hard" data-learn-action="grade" data-grade="3">Qiyin</button>
          <button type="button" class="grade-btn grade-good" data-learn-action="grade" data-grade="4">Yaxshi</button>
          <button type="button" class="grade-btn grade-easy" data-learn-action="grade" data-grade="5">Oson</button>
        </div>`;
    }
  } else if (learnMode === "dictation") {
    const done = learnDict && learnDict.idx === learnIdx;
    inner += `<span class="tag">HSK ${learnLevel}</span> <span class="tag">${esc(q.kind)}</span>
      ${done ? `<p class="learn-word zh-text" style="font-size:clamp(32px,6vw,44px)">${esc(q.word)}</p>` : `<p class="learn-word zh-text" style="font-size:clamp(32px,6vw,44px)" aria-hidden="true">• • •</p>`}
      <p class="hint">Ovozni tinglang va gapni pinyin bilan yozing (ohangsiz ham bo‘ladi).</p>
      <div class="learn-actions"><button class="play" type="button" style="margin-left:0" aria-label="Gapni tinglash" data-audio="${escAttr(ex.audio || "")}" data-zh="${escAttr(ex.zh)}">▶ Tinglash</button></div>
      <input id="learnDictInput" class="learn-dict-input" type="text" placeholder="pinyin: wo xihuan xuexi hanyu" aria-label="Eshitilgan gap pinyini" ${done ? "disabled" : ""} value="${done ? escAttr(learnDict.value || "") : ""}">`;
    if (!done) {
      inner += `<div class="learn-actions">
        <button type="button" class="btn-primary" data-learn-action="dict-check">Tekshirish</button>
        <button type="button" class="btn-ghost" data-learn-action="dict-skip">Bilmayman</button></div>`;
    } else {
      inner += `<p class="learn-feedback ${learnDict.ok ? "ok" : "err"}">${learnDict.ok ? "To‘g‘ri! " : "To‘g‘ri javob: "}${esc(ex.pinyin)}</p>
        ${learnExampleHtml(ex)}
        <div class="learn-actions"><button type="button" class="btn-primary" data-learn-action="next">Keyingi so‘z →</button></div>`;
    }
  } else {
    if (!learnTest || learnTest.idx !== learnIdx) {
      const pool = learnDeck.words.filter(w => w.word !== q.word && w.examples[0]?.uz);
      const picked = [];
      while (picked.length < 3 && pool.length) {
        const cand = pool[Math.floor(Math.random() * pool.length)];
        if (!picked.includes(cand) && cand.examples[0].uz !== ex.uz) picked.push(cand);
      }
      const options = [
        { text: ex.uz, correct: true },
        ...picked.map(w => ({ text: w.examples[0].uz, correct: false })),
      ];
      for (let i = options.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [options[i], options[j]] = [options[j], options[i]]; }
      learnTest = { idx: learnIdx, options, answered: -1 };
    }
    inner += `<span class="tag">HSK ${learnLevel}</span> <span class="tag">${esc(q.kind)}</span>
      <p class="learn-sentence zh-text">${esc(ex.zh)}</p>
      ${ex.pinyin ? `<p class="pinyin" style="font-size:16px">${esc(ex.pinyin)}</p>` : ""}
      <p class="hint">O‘zbekcha tarjimasi qaysi?</p>
      ${learnTest.options.map((o, oi) => {
        const cls = learnTest.answered >= 0 ? (o.correct ? " correct" : (oi === learnTest.answered ? " wrong" : "")) : "";
        return `<button type="button" class="learn-opt${cls}" data-learn-action="test-opt" data-opt="${oi}" ${learnTest.answered >= 0 ? "disabled" : ""}>${esc(o.text)}</button>`;
      }).join("")}
      ${learnTest.answered >= 0 ? `<div class="learn-actions"><button type="button" class="btn-primary" data-learn-action="next">Keyingi so‘z →</button></div>` : ""}`;
  }
  inner += `</div>`;
  body.innerHTML = inner;
  if (learnMode === "dictation" && !(learnDict && learnDict.idx === learnIdx)) {
    requestAnimationFrame(() => $("learnDictInput")?.focus());
  }
}
async function renderLearn() {
  const body = $("learnBody");
  if (!body || learnBuilding) return;
  learnBuilding = true;
  try {
    if (!learnDeck || learnDeck.level !== learnLevel) {
      body.innerHTML = `<div class="empty">HSK ${learnLevel} so‘zlari yuklanmoqda…</div>`;
      await buildLearnDeck(learnLevel);
      learnQueueLevel = 0;
    }
    if (!learnDeck?.words?.length) {
      body.innerHTML = `<div class="empty" role="alert">Bu daraja uchun so‘zlar topilmadi (korpus yuklanmagan bo‘lishi mumkin).<br><button type="button" class="btn-ghost" data-learn-action="restart">Qayta urinish</button></div>`;
      return;
    }
    buildLearnQueue();
    renderLearnStats();
    renderLearnCard();
  } catch (error) {
    body.innerHTML = `<div class="empty" role="alert">So‘zlarni yuklab bo‘lmadi: ${esc(error.message || "xato")}<br><button type="button" class="btn-ghost" data-learn-action="restart">Qayta urinish</button></div>`;
  } finally {
    learnBuilding = false;
  }
}
function inkBurst(hostEl) {
  if (!hostEl || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const r = hostEl.getBoundingClientRect();
  if (!r.width) return;
  const wrap = document.createElement("span");
  wrap.className = "ink-burst";
  wrap.style.left = `${r.left + r.width / 2}px`;
  wrap.style.top = `${r.top + r.height / 2}px`;
  wrap.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 10; i++) {
    const petal = document.createElement("i");
    const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.5;
    const dist = 34 + Math.random() * 30;
    petal.style.setProperty("--tx", `${Math.cos(ang) * dist}px`);
    petal.style.setProperty("--ty", `${Math.sin(ang) * dist}px`);
    petal.style.background = i % 3 === 0 ? "var(--accent)" : (i % 3 === 1 ? "var(--gold)" : "var(--teal)");
    wrap.appendChild(petal);
  }
  document.body.appendChild(wrap);
  setTimeout(() => wrap.remove(), 760);
}
/* Learner error log (this browser only): dictation and test answers, for the error analysis panel. */
const LEARN_LOG_KEY = "corpus_learn_log";
const LEARN_TONE = {
  "ā": 1, "á": 2, "ǎ": 3, "à": 4, "ē": 1, "é": 2, "ě": 3, "è": 4, "ī": 1, "í": 2, "ǐ": 3, "ì": 4,
  "ō": 1, "ó": 2, "ǒ": 3, "ò": 4, "ū": 1, "ú": 2, "ǔ": 3, "ù": 4, "ǖ": 1, "ǘ": 2, "ǚ": 3, "ǜ": 4,
};
function learnLogLoad() { try { return JSON.parse(localStorage.getItem(LEARN_LOG_KEY) || "[]"); } catch { return []; } }
function learnLogAdd(entry) {
  const log = learnLogLoad();
  log.push({ ...entry, t: Date.now() });
  if (log.length > 2000) log.splice(0, log.length - 2000);
  try { localStorage.setItem(LEARN_LOG_KEY, JSON.stringify(log)); } catch { /* storage blocked */ }
}
function learnToneOfSyl(s) {
  for (const ch of s.normalize("NFC")) if (LEARN_TONE[ch]) return LEARN_TONE[ch];
  return 5;
}
function learnBaseKey(s) { return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-zü]/g, ""); }
/* Tones the learner got wrong: same syllable letters, but a tone mark that differs from the answer. */
function learnToneErrors(given, expected) {
  const g = (given || "").trim().split(/\s+/).filter(Boolean);
  const e = (expected || "").trim().split(/\s+/).filter(Boolean);
  if (!g.length || g.length !== e.length) return [];
  const out = [];
  g.forEach((gs, i) => {
    const tg = learnToneOfSyl(gs), te = learnToneOfSyl(e[i]);
    if (tg !== 5 && te !== 5 && tg !== te && learnBaseKey(gs) === learnBaseKey(e[i])) out.push(te);
  });
  return out;
}
function renderLearnErrors() {
  const box = $("learnErrors");
  if (!box) return;
  const log = learnLogLoad();
  // Hidden until the learner has answered at least one dictation or test question.
  box.hidden = !log.length;
  if (!log.length) { box.innerHTML = ""; return; }
  const acc = (k) => {
    const r = log.filter(x => x.k === k);
    return r.length ? `${Math.round(100 * r.filter(x => x.ok).length / r.length)}% (${r.length} ta)` : "—";
  };
  const wrong = {};
  log.filter(x => !x.ok).forEach(x => { wrong[x.w] = (wrong[x.w] || 0) + 1; });
  const top = Object.entries(wrong).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const tones = [0, 0, 0, 0, 0];
  log.forEach(x => (x.tone || []).forEach(t => { if (t >= 1 && t <= 4) tones[t]++; }));
  const toneLabel = ["", "1-ohang (tekis)", "2-ohang (ko‘tarilish)", "3-ohang (pasayib ko‘tarilish)", "4-ohang (tushish)"];
  const maxTone = Math.max(1, ...tones.slice(1));
  box.innerHTML = `
    <h3>Xatolar tahlili</h3>
    <p class="hint">Aniqlik — diktant: <strong>${esc(acc("dict"))}</strong>, test: <strong>${esc(acc("test"))}</strong>.</p>
    <div class="learn-err-cols">
      <div>
        <h4>Ko‘p adashilgan so‘zlar</h4>
        ${top.length ? `<ul>${top.map(([w, n]) => `<li><span class="zh-text">${esc(w)}</span> — ${n} marta</li>`).join("")}</ul>` : `<p class="hint">Xato yo‘q, ajoyib.</p>`}
      </div>
      <div>
        <h4>Ohang xatolari</h4>
        ${tones.slice(1).some(Boolean)
          ? `<ul class="tone-bars">${tones.slice(1).map((n, i) => `<li><span>${esc(toneLabel[i + 1])}</span><meter min="0" max="${maxTone}" value="${n}">${n}</meter> ${n}</li>`).join("")}</ul>`
          : `<p class="hint">Ohang belgisi bilan yozilgan xato javoblar yo‘q.</p>`}
      </div>
    </div>
    <p><button type="button" class="btn-ghost small" id="learnErrClear">Tarixni tozalash</button></p>`;
}

function learnAdvance(grade) {
  if (learnGradedIdx === learnIdx) return;
  learnGradedIdx = learnIdx;
  const q = learnQueue[learnIdx];
  if (q) srsGrade(q.word, grade);
  learnSessionDone++;
  learnIdx++;
  learnFlipped = false; learnTest = null; learnDict = null;
  renderLearnStats();
  renderLearnCard();
}
document.querySelectorAll("[data-learn-level]").forEach(btn => btn.addEventListener("click", () => {
  if (learnBuilding) return; // avoid relabelling an in-flight deck build
  document.querySelectorAll("[data-learn-level]").forEach(b => { b.classList.toggle("active", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
  learnLevel = +btn.dataset.learnLevel;
  learnQueueLevel = 0; learnTest = null; learnDict = null;
  renderLearn();
}));
document.querySelectorAll("[data-learn-mode]").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll("[data-learn-mode]").forEach(b => { b.classList.toggle("active", b === btn); b.setAttribute("aria-pressed", String(b === btn)); });
  learnMode = btn.dataset.learnMode;
  learnFlipped = false; learnTest = null; learnDict = null;
  renderLearnCard();
}));
$("learnErrors")?.addEventListener("click", e => {
  if (!e.target.closest?.("#learnErrClear")) return;
  if (!confirm("Xatolar tarixini tozalaysizmi?")) return;
  try { localStorage.removeItem(LEARN_LOG_KEY); } catch { /* storage blocked */ }
  renderLearnErrors();
});
$("learnBody")?.addEventListener("click", async e => {
  const btn = e.target.closest?.("[data-learn-action]");
  if (!btn) return;
  const action = btn.dataset.learnAction;
  const entry = currentLearnEntry();
  const ex = entry?.examples[0];
  if (action === "flip") { learnFlipped = true; renderLearnCard(); }
  else if (action === "grade") { const g = +btn.dataset.grade; if (g >= 4) inkBurst(btn); learnAdvance(g); }
  else if (action === "next") { learnIdx++; learnFlipped = false; learnTest = null; learnDict = null; renderLearnCard(); }
  else if (action === "restart") { learnQueueLevel = 0; renderLearn(); }
  else if (action === "goto-search") showView("search");
  else if (action === "dict-check" || action === "dict-skip") {
    if (!entry || !ex || learnGradedIdx === learnIdx || (learnDict && learnDict.idx === learnIdx)) return;
    const value = action === "dict-skip" ? "" : ($("learnDictInput")?.value || "");
    const norm = s => normPin(s, true).replace(/\s+/g, "");
    const ok = action === "dict-check" && value.trim() !== "" && norm(value) === norm(ex.pinyin);
    const qd = learnQueue[learnIdx];
    if (qd) learnLogAdd({ w: qd.word, k: "dict", ok, tone: action === "dict-check" ? learnToneErrors(value, ex.pinyin) : [] });
    learnAdvance(ok ? 4 : 1);
    // learnAdvance moved to the next card — step back and show the answered
    // dictation result (the grade is already recorded exactly once):
    learnIdx--;
    learnSessionDone--;
    learnDict = { idx: learnIdx, value, ok };
    if (ok) inkBurst(btn);
    renderLearnCard();
  } else if (action === "test-opt") {
    if (!entry || learnGradedIdx === learnIdx || !learnTest || learnTest.answered >= 0) return;
    learnGradedIdx = learnIdx;
    const oi = +btn.dataset.opt;
    learnTest.answered = oi;
    const correct = !!learnTest.options[oi]?.correct;
    const q = learnQueue[learnIdx];
    if (q) { srsGrade(q.word, correct ? 4 : 1); learnLogAdd({ w: q.word, k: "test", ok: correct, tone: [] }); }
    renderLearnErrors();
    if (correct) inkBurst(btn);
    learnSessionDone++;
    renderLearnStats();
    renderLearnCard();
  }
});
$("learnBody")?.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.id === "learnDictInput") {
    e.preventDefault();
    document.querySelector('[data-learn-action="dict-check"]')?.click();
  }
});

/* ---------------- init ---------------- */
fetch("hsk_words.json").then(r => r.json()).then(words => {
  wordSet = new Set(words);
  maxWordLen = Math.max(1, ...[...wordSet].map(w => w.length));
  renderHeroSyntax();
  if (currentView === "search") render(); // segmentation-dependent highlights now correct
}).catch(() => {});

(async function init() {
  // Web fonts are added from script (not <link>) so they do not block first paint.
  const fontLink = document.createElement("link");
  fontLink.rel = "stylesheet";
  fontLink.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Serif+SC:wght@600;900&display=swap";
  document.head.append(fontLink);
  // Render the landing view immediately; auth resolution upgrades it.
  // ?tab=<view> opens that section (used by word.html and worksheet.html links).
  const TAB_PARAM_VIEWS = ["home", "search", "learn", "stats", "add", "mine", "profile", "favorites", "about"];
  const tabParam = initialParams.get("tab");
  const requestedView = TAB_PARAM_VIEWS.includes(tabParam) ? tabParam : "home";
  // Protected sections wait for the restored session (below): opening them now would bounce to the
  // login form, and showing home first would flash the landing page before the requested section.
  if (supabaseClient && !GUEST_VIEWS.includes(requestedView)) {
    // view-home is visible in the markup; hide every section until the session decides what to show.
    document.querySelectorAll(".view").forEach(v => { v.hidden = true; });
  } else {
    showView(requestedView);
  }
  loadSiteStatus();
  try {
    const response = await fetch("/api/health");
    const health = response.ok ? await response.json().catch(() => null) : null;
    productionApi = Boolean(health?.ok && health.mode === "production");
    localApi = Boolean(health?.ok && !productionApi);
    // Local-server mode must win over a present Supabase config (site/config.js
    // ships real keys): otherwise logins go to Supabase and local accounts break.
    if (localApi && !productionApi) supabaseClient = null;
  } catch {}

  if (supabaseClient) {
    try {
      const { data } = await supabaseClient.auth.getSession();
      currentUser = data.session?.user || null;
      if (currentUser) profile = await fetchProfile(currentUser);
    } catch {}
    // Session is known now: open the requested protected section directly (no landing-page flash).
    if (!GUEST_VIEWS.includes(requestedView)) showView(requestedView);
    supabaseClient.auth.onAuthStateChange(async (event, session) => {
      currentUser = session?.user || null;
      if (event === "TOKEN_REFRESHED") {
        // Silent refresh: never re-render views or clobber in-progress edits.
        if (currentUser) profile = await fetchProfile(currentUser).catch(() => profile);
        return;
      }
      if (event === "INITIAL_SESSION") {
        // Restored session on page load: update UI state only — never yank
        // the visitor from the landing view to Search.
        profile = currentUser ? await fetchProfile(currentUser).catch(() => profile) : null;
        setSessionUI();
        return;
      }
      profile = currentUser ? await fetchProfile(currentUser) : null;
      setSessionUI();
      const ae = document.activeElement;
      if (!(ae && (ae.id === "pfName" || ae.id === "pfOcc"))) fillProfile();
      if (event === "SIGNED_OUT") {
        dataLoaded = false; DATA = []; apiRows = null; apiSearchKey = ""; publicStats = null;
        minePage = 1;
        showView("home");
        await loadData(true); // Supabase-direct mode: reload public data as guest
      }
      if (currentUser) {
        if (event === "PASSWORD_RECOVERY") showView("reset");
        else if (pendingAdminView) postAuthView();
        else if (["home", "login", "register"].includes(currentView)) showView("search");
        renderMine();
        if (profile?.role === "admin") renderAdmin();
        if (event === "SIGNED_IN") trySyncFavorites();
      }
    });
    setSessionUI();
    fillProfile();
    await loadData();
    trySyncFavorites();
    if (currentUser) {
      renderMine();
      if (profile?.role === "admin") renderAdmin();
    }
  } else if (localApi) {
    try {
      const response = await fetch("/api/auth/me");
      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        currentUser = data.user || null;
        profile = data.profile || null;
      }
    } catch {}
    setSessionUI();
    fillProfile();
    await loadData();
  } else if (productionApi) {
    setSessionUI();
    $("authNotice").hidden = false;
    $("authNotice").textContent = "Autentifikatsiya sozlanmagan. Tizimga kirish uchun Supabase URL va public anon kalit kerak.";
    fillProfile();
    loadData().then(syncHeroCount); // search and stats come from /api; do not hold up the landing view on the corpus download
  } else {
    const demo = demoSessionUser();
    if (demo) currentUser = { email: demo.email, name: demo.name, occupation: demo.occupation, role: demo.role || "user" };
    setSessionUI();
    fillProfile();
    await loadData();
  }
  if (pendingAdminView) {
    // /admin deep link: admins land on the panel, signed-out visitors get the
    // login form (postAuthView completes the trip after sign-in).
    if (isAdminUser()) { pendingAdminView = false; showView("admin"); }
    else if (gated()) {
      showView("login");
      setTimeout(() => setMsg("liMsg", "Admin panel uchun avval tizimga kiring.", "err"), 0);
    } else { pendingAdminView = false; showView("admin"); } // guard bounces non-admins to "mine"
  } else if (initialQ || initialParams.get("lesson") || initialParams.get("hsk")) {
    els.q.value = initialQ || "";
    if (initialParams.get("whole") === "1") els.whole.checked = true;
    if (initialParams.get("checked") === "1") els.onlyChecked.checked = true;
    const hskParam = initialParams.get("hsk");
    if (hskParam && els.level && [...els.level.options].some(o => o.value === hskParam)) els.level.value = hskParam;
    page = 0;
    showView("search");
  } else if (requestedView !== "home") {
    showView(requestedView);
  }
})();

/* ---------------- ambient generative music (Ink & Silk) ----------------
 * A quiet pentatonic pluck melody (gong-shang-jue-zhi-yu) synthesized live
 * with WebAudio — no audio file, no licensing. Browsers block sound before
 * the first user gesture, so playback starts on the first pointer/key
 * interaction (and the header ♪ toggle controls/persists it). */
let ambientCtx = null, ambientMaster = null, ambientTimer = null, ambientDucked = false;
let ambientOn = true;
try { ambientOn = localStorage.getItem("corpus_ambient") !== "off"; } catch {}
const AMBIENT_BASE = .14, AMBIENT_DUCK = .045;
function ambientPluck(freq, vel = 1, when = 0) {
  const t = ambientCtx.currentTime + .03 + when;
  const osc = ambientCtx.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(freq * .996, t + .8);
  const g = ambientCtx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(.5 * vel, t + .012);
  g.gain.exponentialRampToValueAtTime(.0001, t + 1.15);
  osc.connect(g); g.connect(ambientMaster);
  const sparkle = ambientCtx.createOscillator();
  sparkle.type = "sine";
  sparkle.frequency.setValueAtTime(freq * 2, t);
  const sg = ambientCtx.createGain();
  sg.gain.setValueAtTime(.09, t);
  sg.gain.exponentialRampToValueAtTime(.0001, t + .5);
  sparkle.connect(sg); sg.connect(ambientMaster);
  osc.start(t); osc.stop(t + 1.2);
  sparkle.start(t); sparkle.stop(t + .55);
}
function ambientStart() {
  if (!ambientOn) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ambientCtx) {
    ambientCtx = new AC();
    const filter = ambientCtx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 1900; filter.Q.value = .4;
    ambientMaster = ambientCtx.createGain();
    ambientMaster.gain.value = 0;
    ambientMaster.connect(filter); filter.connect(ambientCtx.destination);
    const delay = ambientCtx.createDelay(1); delay.delayTime.value = .38;
    const fb = ambientCtx.createGain(); fb.gain.value = .3;
    const wet = ambientCtx.createGain(); wet.gain.value = .45;
    filter.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(ambientCtx.destination);
    const padGain = ambientCtx.createGain(); padGain.gain.value = .035;
    padGain.connect(ambientMaster);
    for (const f of [146.83, 220]) {
      const o = ambientCtx.createOscillator(); o.type = "triangle"; o.frequency.value = f;
      o.connect(padGain); o.start();
    }
    // A calm folk-inspired pentatonic melody (D gong mode), looped with a
    // higher-octave variation and occasional guzheng-style glissandi.
    const D4 = 293.66, E4 = 329.63, FS4 = 369.99, A4 = 440, B4 = 493.88,
      D5 = 587.33, E5 = 659.25, FS5 = 739.99, A5 = 880;
    const MELODY = [
      A4, FS4, E4, D4, E4, FS4, A4, null,
      B4, A4, FS4, E4, FS4, E4, D4, null,
      A4, B4, D5, B4, A4, FS4, E4, null,
      FS4, E4, D4, null, null, null, null, null,
      A5, FS5, E5, D5, E5, FS5, A5, null,
      B4, A4, FS4, E4, FS4, E4, D4, null,
      D5, B4, A4, FS4, A4, B4, FS5, null,
      E5, D5, A4, FS4, D4, null, null, null,
    ];
    const GLISS = [D4, E4, FS4, A4, B4, D5, E5, FS5];
    let mIdx = 0;
    const step = () => {
      const f = MELODY[mIdx % MELODY.length];
      if (mIdx % MELODY.length === 0 && Math.random() < .3) {
        GLISS.forEach((gf, i) => ambientPluck(gf, .5, i * .045));
      } else if (f) {
        ambientPluck(f, .8 + Math.random() * .3);
      }
      mIdx++;
    };
    step();
    ambientTimer = setInterval(step, 470);
  }
  ambientCtx.resume().catch(() => {});
  ambientMaster.gain.setTargetAtTime(ambientDucked ? AMBIENT_DUCK : AMBIENT_BASE, ambientCtx.currentTime, 1.1);
}
function ambientStop() {
  if (ambientTimer) { clearInterval(ambientTimer); ambientTimer = null; }
  if (ambientCtx && ambientMaster) {
    ambientMaster.gain.setTargetAtTime(0, ambientCtx.currentTime, .25);
    const ctx = ambientCtx;
    setTimeout(() => ctx.close().catch(() => {}), 700);
    ambientCtx = null; ambientMaster = null;
  }
}
function ambientSetDuck(on) {
  ambientDucked = on;
  if (ambientCtx && ambientMaster) {
    ambientMaster.gain.setTargetAtTime(on ? AMBIENT_DUCK : AMBIENT_BASE, ambientCtx.currentTime, .35);
  }
}
function paintMusicBtn() {
  const btn = $("musicToggle");
  if (btn) { btn.setAttribute("aria-pressed", String(ambientOn)); btn.classList.toggle("is-on", ambientOn); }
}
$("musicToggle")?.addEventListener("click", () => {
  ambientOn = !ambientOn;
  try { localStorage.setItem("corpus_ambient", ambientOn ? "on" : "off"); } catch {}
  paintMusicBtn();
  if (ambientOn) ambientStart(); else ambientStop();
});
paintMusicBtn();
if (ambientOn) {
  ambientStart(); // may stay suspended until the first gesture (autoplay policy)
  const kick = () => { if (ambientOn) ambientStart(); };
  window.addEventListener("pointerdown", kick);
  window.addEventListener("touchstart", kick, { passive: true });
  window.addEventListener("keydown", kick);
  window.addEventListener("focus", kick);
}
document.addEventListener("visibilitychange", () => {
  if (!ambientCtx) return;
  if (document.hidden) ambientCtx.suspend().catch(() => {});
  else if (ambientOn) ambientCtx.resume().catch(() => {});
});
document.addEventListener("play", () => ambientSetDuck(true), true);
const ambientUnduck = () => setTimeout(() => {
  if (![...document.querySelectorAll("audio")].some(a => !a.paused)) ambientSetDuck(false);
}, 350);
document.addEventListener("ended", ambientUnduck, true);
document.addEventListener("pause", ambientUnduck, true);
window.__corpusAmbientState = () => ambientCtx ? ambientCtx.state : "none";

/* ---------------- visual FX (pure decoration, no data logic) ---------------- */
(function visualFx() {
  const root = document.documentElement;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  /* theme toggle */
  const themeBtn = $("themeToggle");
  const syncThemeBtn = () => {
    const dark = root.dataset.theme === "dark";
    themeBtn?.setAttribute("aria-label", dark ? "Yorug‘ rejimni yoqish" : "Qorong‘u rejimni yoqish");
    themeBtn?.setAttribute("aria-pressed", String(dark));
  };
  themeBtn?.addEventListener("click", () => {
    const dark = root.dataset.theme !== "dark";
    root.dataset.theme = dark ? "dark" : "light";
    try { localStorage.setItem("corpus_theme", root.dataset.theme); } catch { /* ignore */ }
    syncThemeBtn();
  });
  syncThemeBtn();

  /* header shadow + reading progress + back-to-top */
  const header = document.querySelector(".site-header");
  const progress = $("scrollProgress");
  const toTop = $("toTop");
  let ticking = false;
  const onScroll = () => {
    const y = window.scrollY;
    header?.classList.toggle("scrolled", y > 8);
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max) : 0})`;
    toTop?.classList.toggle("show", y > 650);
    ticking = false;
  };
  window.addEventListener("scroll", () => {
    if (!ticking) { ticking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  onScroll();
  toTop?.addEventListener("click", () =>
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" }));

  /* sliding pill behind the active tab */
  const tabs = $("appTabs");
  const indicator = tabs?.querySelector(".tab-indicator");
  const placeIndicator = () => {
    const active = tabs?.querySelector("button.active:not([hidden])");
    if (!active || !indicator || window.matchMedia("(max-width: 900px)").matches) return;
    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.transform = `translateX(${active.offsetLeft - 4}px)`;
  };
  requestAnimationFrame(placeIndicator);
  window.addEventListener("resize", placeIndicator);
  window.addEventListener("load", placeIndicator);
  tabs?.addEventListener("click", () => requestAnimationFrame(placeIndicator));
  if (tabs && indicator) {
    new MutationObserver(placeIndicator).observe(tabs, { subtree: true, attributes: true, attributeFilter: ["class"] });
  }

  /* Ctrl/Cmd+K or "/" jumps to search */
  document.addEventListener("keydown", e => {
    const tag = document.activeElement?.tagName;
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      showView("search");
      setTimeout(() => els.q?.focus(), 60);
    } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      showView("search");
      setTimeout(() => els.q?.focus(), 60);
    }
  });

  /* scroll reveal */
  const revealEls = document.querySelectorAll(".reveal");
  if (reducedMotion || !("IntersectionObserver" in window)) {
    revealEls.forEach(el => el.classList.add("in"));
  } else {
    const revealIO = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add("in"); revealIO.unobserve(entry.target); }
      }
    }, { threshold: .1, rootMargin: "0px 0px -6% 0px" });
    revealEls.forEach(el => revealIO.observe(el));
  }

  /* animated counters for stats numbers (integers only, e.g. skips "4,6") */
  const animateCount = el => {
    if (el.dataset.counted) return;
    el.dataset.counted = "1";
    const raw = el.textContent.trim();
    if (!/^\d{1,3}(,\d{3})*$|^\d+$/.test(raw)) return;
    const target = Number(raw.replace(/,/g, ""));
    if (!target || reducedMotion) return;
    const duration = 1150;
    const start = performance.now();
    const frame = now => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased).toLocaleString();
      if (p < 1) requestAnimationFrame(frame);
      else el.textContent = target.toLocaleString();
    };
    requestAnimationFrame(frame);
  };
  if (!reducedMotion && "IntersectionObserver" in window) {
    const countIO = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) { animateCount(entry.target); countIO.unobserve(entry.target); }
      }
    }, { threshold: .35 });
    const watchCounters = () => {
      document.querySelectorAll(".home-stat .num:not([data-counted]):not([data-observed]), .stat-card .num:not([data-counted]):not([data-observed])")
        .forEach(el => { el.dataset.observed = "1"; countIO.observe(el); });
    };
    watchCounters();
    const counterMO = new MutationObserver(watchCounters);
    for (const id of ["homeStats", "statCards", "adminOverview"]) {
      const host = $(id);
      if (host) counterMO.observe(host, { childList: true, subtree: true });
    }
  }

  /* hero: 3D tilt on the example card + glyph parallax */
  const hero = document.querySelector(".hero");
  const tiltCard = document.querySelector(".example-pair.tilt");
  const glyphs = document.querySelector(".glyph-field");
  const finePointer = window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;
  if (hero && !reducedMotion && finePointer) {
    const tiltArea = $("view-home") || hero;
    const clampHalf = v => Math.max(-.5, Math.min(.5, v));
    tiltArea.addEventListener("mousemove", e => {
      const rect = hero.getBoundingClientRect();
      const x = clampHalf((e.clientX - rect.left) / rect.width - .5);
      const y = clampHalf((e.clientY - rect.top) / rect.height - .5);
      if (tiltCard) tiltCard.style.transform =
        `perspective(950px) rotateY(${(x * 5).toFixed(2)}deg) rotateX(${(-y * 5).toFixed(2)}deg) translateY(-2px)`;
      if (glyphs) glyphs.style.transform = `translate3d(${(x * -16).toFixed(1)}px, ${(y * -11).toFixed(1)}px, 0)`;
    });
    tiltArea.addEventListener("mouseleave", () => {
      if (tiltCard) tiltCard.style.transform = "";
      if (glyphs) glyphs.style.transform = "";
    });
  }

  /* hero: rotating example sentences (crossfade) */
  const exZh = $("heroExZh"), exPin = $("heroExPin"), exUz = $("heroExUz"), exTag = $("heroExTag");
  if (tiltCard && exZh && exPin && exUz && !reducedMotion) {
    const examples = [
      { zh: "我是学生。", pin: "wǒ shì xuésheng.", uz: "Men talabaman.", tag: "HSK 1" },
      { zh: "我学习汉语。", pin: "wǒ xuéxí hànyǔ.", uz: "Men xitoy tilini o‘rganaman.", tag: "HSK 1" },
      { zh: "今天天气很好。", pin: "jīntiān tiānqì hěn hǎo.", uz: "Bugun ob-havo juda yaxshi.", tag: "HSK 2" },
      { zh: "谢谢你的帮助。", pin: "xièxie nǐ de bāngzhù.", uz: "Yordamingiz uchun rahmat.", tag: "HSK 2" },
    ];
    let exIndex = 0, exPaused = false;
    tiltCard.addEventListener("mouseenter", () => { exPaused = true; });
    tiltCard.addEventListener("mouseleave", () => { exPaused = false; });
    tiltCard.addEventListener("focusin", () => { exPaused = true; });
    tiltCard.addEventListener("focusout", () => { exPaused = false; });
    setInterval(() => {
      if (exPaused || document.hidden || currentView !== "home") return;
      exIndex = (exIndex + 1) % examples.length;
      tiltCard.classList.add("swap-out");
      setTimeout(() => {
        const ex = examples[exIndex];
        exZh.textContent = ex.zh; exPin.textContent = ex.pin; exUz.textContent = ex.uz;
        if (exTag) exTag.textContent = ex.tag;
        const heroPlay = $("heroPlay");
        if (heroPlay) heroPlay.dataset.zh = ex.zh;
        renderHeroSyntax();
        tiltCard.classList.remove("swap-out");
      }, 340);
    }, 4600);
  }

  /* hero: signature writing-glyph cycle （语→汉→词→句→言， brush-wipe reveal) */
  const glyphEl = $("heroGlyphChar"), glyphPin = $("heroGlyphPin"), glyphUz = $("heroGlyphUz");
  if (glyphEl && glyphPin && glyphUz && !reducedMotion) {
    const glyphs = [
      { ch: "语", pin: "yǔ", uz: "til, nutq" },
      { ch: "汉", pin: "hàn", uz: "xan (xitoy)" },
      { ch: "词", pin: "cí", uz: "so‘z" },
      { ch: "句", pin: "jù", uz: "gap" },
      { ch: "言", pin: "yán", uz: "aytmoq" },
    ];
    let glyphIndex = 0;
    setInterval(() => {
      if (document.hidden || currentView !== "home") return;
      glyphIndex = (glyphIndex + 1) % glyphs.length;
      const g = glyphs[glyphIndex];
      glyphEl.style.animation = "none";
      void glyphEl.offsetWidth;
      glyphEl.textContent = g.ch;
      glyphPin.textContent = g.pin;
      glyphUz.textContent = g.uz;
      glyphEl.style.animation = "";
    }, 3600);
  }

  /* hero: drifting ink motes (lightweight canvas, pauses off-home) */
  const inkCanvas = $("inkCanvas");
  const heroEl = document.querySelector(".hero");
  if (inkCanvas && heroEl && !reducedMotion) {
    const ctx = inkCanvas.getContext("2d");
    const COLORS = ["188,59,42", "201,138,27", "18,115,106"];
    let W = 0, H = 0, motes = [];
    const resizeInk = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      W = heroEl.clientWidth; H = heroEl.clientHeight;
      inkCanvas.width = W * dpr; inkCanvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = (anywhere) => ({
      x: Math.random() * W,
      y: anywhere ? Math.random() * H : H + 6,
      r: 1 + Math.random() * 2.4,
      vy: .18 + Math.random() * .35,
      phase: Math.random() * Math.PI * 2,
      sway: 8 + Math.random() * 18,
      color: COLORS[(Math.random() * COLORS.length) | 0],
      alpha: .18 + Math.random() * .38,
    });
    const seedInk = () => {
      const n = Math.max(16, Math.min(44, Math.round(W / 28)));
      motes = Array.from({ length: n }, () => spawn(true));
    };
    resizeInk(); seedInk();
    window.addEventListener("resize", () => { resizeInk(); seedInk(); });
    window.addEventListener("load", () => { resizeInk(); seedInk(); });
    const tickInk = (t) => {
      requestAnimationFrame(tickInk);
      if (document.hidden || currentView !== "home" || !W) return;
      ctx.clearRect(0, 0, W, H);
      for (const m of motes) {
        m.y -= m.vy;
        const x = m.x + Math.sin(t / 1600 + m.phase) * m.sway * .14;
        if (m.y < -8) Object.assign(m, spawn(false));
        ctx.beginPath();
        ctx.fillStyle = `rgba(${m.color},${m.alpha})`;
        ctx.arc(x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    requestAnimationFrame(tickInk);
  }
})();
