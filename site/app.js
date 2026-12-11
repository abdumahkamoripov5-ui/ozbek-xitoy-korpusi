"use strict";
const PAGE = 50;
const LS_KEY = "corpus_local_additions";
const PROTECTED_VIEWS = ["add", "mine", "admin", "profile"];
let DATA = [], page = 0, currentAudio = null, currentAudioBtn = null, currentView = "search";
let currentUser = null, profile = null, dataLoaded = false, dataError = "";
let wordSet = new Set(), maxWordLen = 1;
let productionApi = false, localApi = false;
let minePage = 1, adminPage = 1, pairsPage = 1, usersPage = 1, adminSection = "queue";
let apiRows = null, apiSearchKey = "", apiSearchError = "", apiSearchController = null, apiSearchRequest = 0;
let publicStats = null;

/* ---------- Supabase (optional; empty config = demo mode) ---------- */
let supabase = null;
try {
  if (window.SUPABASE_URL && window.SUPABASE_ANON_KEY && window.supabase?.createClient) {
    supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  }
} catch { supabase = null; }
const SUPA_ON = Boolean(supabase);
const AUTH_ON = () => SUPA_ON || localApi || productionApi;
const gated = () => AUTH_ON() && !currentUser;
const LS_USERS = "corpus_demo_users", LS_SESSION = "corpus_demo_session";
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

const $ = id => document.getElementById(id);
const els = {
  q: $("q"), level: $("level"), genre: $("genre"), direction: $("direction"), whole: $("whole"),
  onlyChecked: $("onlyChecked"),
  showPinyin: $("showPinyin"), list: $("list"), stats: $("stats"), pageInfo: $("pageInfo"),
  prev: $("prev"), next: $("next"),
};

async function apiRequest(path, { method = "GET", body, signal, auth = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth && supabase) {
    const { data } = await supabase.auth.getSession();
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

function apiSearchParams() {
  const params = new URLSearchParams({ page: String(page + 1), limit: String(PAGE), sort: "id" });
  const q = els.q.value.trim();
  if (q) params.set("q", q);
  if (els.whole.checked) params.set("whole", "1");
  if (els.onlyChecked.checked) params.set("checked", "1");
  if (els.level.value) params.set("hsk", els.level.value);
  if (els.genre.value) params.set("domain", els.genre.value);
  return params;
}

function currentSearchKey() {
  return apiSearchParams().toString();
}

/* ---------- helpers ---------- */
function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
function normUz(s) { return (s || "").toLowerCase().replace(/[ʻʼ‘’`´]/g, "'"); }
function normPin(s, isQuery = false) {
  let t = (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ü/g, "u");
  if (isQuery) t = t.replace(/u:/g, "u").replace(/v/g, "u");
  return t;
}
function uzTokens(s) { return normUz(s).split(/[\s,.;:!?()«»"“”]+/u).filter(Boolean); }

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

function matches(r, qRaw, whole) {
  if (!qRaw) return true;
  const q = qRaw.toLowerCase();
  if (!whole) {
    return (r.zh || "").toLowerCase().includes(q)
      || normUz(r.uz).includes(normUz(qRaw))
      || normPin(r.pinyin).includes(normPin(qRaw, true))
      || (r.target_word || "").toLowerCase().includes(q);
  }
  const segTokens = (r.zh_seg || "").split(/\s+/).filter(Boolean);
  if (segTokens.includes(qRaw.trim())) return true;
  if (!segTokens.length && (r.zh || "").includes(qRaw.trim())) return true;
  if (normPin(r.pinyin).split(/\s+/).includes(normPin(qRaw, true))) return true;
  return uzTokens(r.uz).includes(normUz(qRaw));
}

function filtered() {
  const q = els.q.value.trim();
  return DATA.filter(r =>
    (!els.onlyChecked.checked || r.checked) &&
    (!els.level.value || r.hsk === +els.level.value) &&
    (!els.genre.value || r.domain === els.genre.value) &&
    matches(r, q, els.whole.checked));
}

/* ---------- views ---------- */
function showView(name) {
  if (gated() && PROTECTED_VIEWS.includes(name)) {
    name = "login";
    setTimeout(() => setMsg("liMsg", "Davom etish uchun avval tizimga kiring.", "err"), 0);
  }
  if (name === "admin" && !(profile?.role === "admin" || currentUser?.role === "admin")) name = "mine";
  currentView = name;
  document.querySelectorAll(".tabs button").forEach(b => {
    const active = b.dataset.view === name;
    b.classList.toggle("active", active);
    if (active) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== "view-" + name);
  if (name === "search") render();
  if (name === "stats") renderStats();
  if (name === "mine") renderMine();
  if (name === "admin") renderAdmin();
  window.scrollTo({ top: 0 });
}
function setMsg(id, text, cls) { const m = $(id); if (m) { m.textContent = text || ""; m.className = "form-msg " + (cls || ""); } }

function setSessionUI(initial = false) {
  const isAdmin = profile?.role === "admin" || currentUser?.role === "admin";
  $("authGuest").hidden = !!currentUser;
  $("authUser").hidden = !currentUser;
  $("appTabs").hidden = false;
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

/* ---------- search view ---------- */
function render() {
  if (productionApi) {
    renderApiSearch();
    return;
  }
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
  const key = currentSearchKey();
  if (key === apiSearchKey && apiRows !== null) {
    els.stats.textContent = `Tasdiqlangan korpus · ${apiSearchTotal.toLocaleString()} ta natija`;
    els.pageInfo.textContent = `Sahifa ${page + 1} / ${apiSearchPages}`;
    els.prev.disabled = page <= 0;
    els.next.disabled = page >= apiSearchPages - 1;
    if (apiSearchError) {
      els.list.innerHTML = `<div class="empty" role="alert">${esc(apiSearchError)}<br><button type="button" class="retry-search">Qayta urinish</button></div>`;
      els.list.querySelector(".retry-search").addEventListener("click", () => {
        apiRows = null;
        apiSearchKey = "";
        renderApiSearch();
      });
      return;
    }
    paintResults(apiRows);
    return;
  }

  const requestId = ++apiSearchRequest;
  if (apiSearchController) apiSearchController.abort();
  apiSearchController = new AbortController();
  els.list.setAttribute("aria-busy", "true");
  els.list.innerHTML = '<div class="empty" role="status">Qidiruv natijalari yuklanmoqda…</div>';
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
    els.stats.textContent = `Tasdiqlangan korpus · ${apiSearchTotal.toLocaleString()} ta natija`;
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
    els.list.innerHTML = `<div class="empty" role="alert">${esc(apiSearchError)}</div>`;
  } finally {
    if (requestId === apiSearchRequest) {
      els.list.setAttribute("aria-busy", "false");
      apiSearchController = null;
    }
  }
}

function paintResults(rows) {
  const q = els.q.value.trim();
  const whole = els.whole.checked;
  els.list.setAttribute("aria-busy", "false");
  if (!rows.length) {
    els.list.innerHTML = `<div class="empty">${productionApi
      ? "Hech narsa topilmadi. Qidiruv yoki filtrlarni o‘zgartiring."
      : dataError
        ? "Korpusni yuklab bo‘lmadi. Sahifani yangilab qayta urinib ko‘ring."
        : els.onlyChecked.checked && DATA.length
          ? "Tekshirilgan yozuvlar hali yo‘q (import qilingan gaplar tekshirilmagan)."
          : "Hech narsa topilmadi. Qidiruvni o‘zgartiring."}</div>`;
    return;
  }
  const zhLeft = els.direction.value === "zh-uz";
  els.list.innerHTML = rows.map(r => {
    const left = zhLeft
      ? { lang: "Xitoycha (X)", text: r.zh, kind: "zh", pinyin: r.pinyin }
      : { lang: "O‘zbekcha (Y)", text: r.uz, kind: "uz", pinyin: "" };
    const right = zhLeft
      ? { lang: "O‘zbekcha (Y)", text: r.uz, kind: "uz", pinyin: "" }
      : { lang: "Xitoycha (X)", text: r.zh, kind: "zh", pinyin: r.pinyin };
    const col = c => `
      <div class="col ${c.kind === "zh" ? "zh-col" : "uz-col"}">
        <div class="lang ${c.kind}">${c.lang}</div>
        <div class="maintext">${hl(c.text, q, whole, c.kind)}</div>
        ${c.pinyin && els.showPinyin.checked ? `<div class="pinyin">${hl(c.pinyin, q, whole, "pinyin")}</div>` : ""}
      </div>`;
    return `
    <article class="pair">
      <div class="cols">${col(left)}${col(right)}</div>
      <div class="meta">
        <span>Manba: ${esc(r.source)}</span>
        <span class="tag">${esc(r.domain)}</span>
        ${r.hsk ? `<span class="tag">HSK ${r.hsk}</span>` : ""}
        ${r.target_word ? `<span class="tag">so‘z: ${esc(r.target_word)}</span>` : ""}
        ${r.checked ? '<span class="tag">✓ tekshirilgan</span>' : ""}
        ${r.local_pending ? '<span class="tag">Tekshiruvda (faqat bu brauzerda)</span>' : ""}
        ${r.audio || r.audio_url ? `<button class="play" type="button" aria-label="Xitoycha gapni tinglash" data-audio="${esc(r.audio || r.audio_url)}">▶ Tinglash</button>` : ""}
      </div>
    </article>`;
  }).join("");

  els.list.querySelectorAll(".play").forEach(btn => btn.addEventListener("click", () => playAudio(btn)));
}

function playAudio(btn) {
  if (currentAudioBtn === btn && currentAudio && !currentAudio.paused) {
    currentAudio.pause();
    return;
  }
  if (currentAudio) currentAudio.pause();
  const path = btn.dataset.audio;
  const audio = new Audio();
  let triedRaw = false, sourceAttempt = 0;
  currentAudio = audio;
  currentAudioBtn = btn;
  btn.disabled = true;
  btn.textContent = "Yuklanmoqda…";
  btn.setAttribute("aria-label", "Ovoz yuklanmoqda");
  const reset = () => {
    btn.disabled = false;
    btn.textContent = "▶ Tinglash";
    btn.setAttribute("aria-label", "Xitoycha gapni tinglash");
  };
  const failed = () => {
    btn.disabled = false;
    btn.textContent = "Ovoz mavjud emas";
    btn.setAttribute("aria-label", "Bu gap uchun ovoz ijro etilmadi");
    btn.classList.add("play-error");
  };
  const fallback = () => {
    if (triedRaw) {
      failed();
      return;
    }
    triedRaw = true;
    audio.src = path.startsWith("http")
      ? path
      : "https://raw.githubusercontent.com/abdumahkamoripov5-ui/ozbek-xitoy-korpusi/main/" + path.replace(/^\/+/, "");
    audio.load();
    playCurrentSource();
  };
  const playCurrentSource = () => {
    const attempt = ++sourceAttempt;
    audio.play().catch(() => {
      if (attempt !== sourceAttempt) return;
      if (!triedRaw) fallback();
      else failed();
    });
  };
  audio.addEventListener("play", () => {
    btn.disabled = false;
    btn.textContent = "⏸ To‘xtatish";
    btn.setAttribute("aria-label", "Ovozni to‘xtatish");
    btn.classList.remove("play-error");
  });
  audio.addEventListener("pause", reset);
  audio.addEventListener("ended", reset);
  audio.addEventListener("error", () => {
    if (!triedRaw) fallback();
    else failed();
  });
  audio.src = path.startsWith("http") ? path : new URL(`../${path.replace(/^\/+/, "")}`, window.location.href).href;
  playCurrentSource();
  currentAudio = audio;
  currentAudioBtn = btn;
}

/* ---------- stats view ---------- */
function bars(el, entries) {
  const max = entries.length ? Math.max(...entries.map(([, value]) => Number(value) || 0), 1) : 1;
  el.innerHTML = entries.map(([label, n]) => `
    <div class="bar-row"><span>${esc(label)}</span>
    <span class="bar"><i style="width:${Math.round(n / max * 100)}%"></i></span>
    <span class="cnt">${n.toLocaleString()}</span></div>`).join("")
    || '<p class="hint">Ma’lumot yo‘q</p>';
}
function counter(items) { const m = new Map(); for (const x of items) m.set(x, (m.get(x) || 0) + 1); return m; }

function renderStats() {
  if (productionApi) {
    if (publicStats) renderPublicStats();
    else loadPublicStats();
    return;
  }
  if (!DATA.length) return;
  const withAudio = DATA.filter(r => r.audio).length;
  const targetWords = new Set(DATA.map(r => r.target_word).filter(Boolean));
  const words = targetWords.size
    ? targetWords.size
    : new Set(DATA.flatMap(r => (r.zh_seg || "").split(/\s+/).filter(Boolean))).size;
  const avg = words ? (DATA.length / words).toFixed(1).replace(".", ",") : "0";
  $("homePairCount").textContent = DATA.filter(r => !r.local_pending).length.toLocaleString();
  $("topUzBlock").hidden = false;
  $("topZhBlock").hidden = false;
  $("statCards").innerHTML = [
    [DATA.length, "gap juftliklari"],
    [words, "noyob so‘zlar"],
    [withAudio, "ovozli gaplar"],
    [avg, "o‘rtacha gap / so‘z"],
  ].map(([n, l]) => `<div class="stat-card"><div class="num">${n.toLocaleString()}</div><div class="lbl">${l}</div></div>`).join("");

  bars($("byLevel"), [...counter(DATA.map(r => r.hsk ? `HSK ${r.hsk}` : "Darajasiz"))].sort((a, b) => a[0].localeCompare(b[0])));
  bars($("byGenre"), [...counter(DATA.map(r => r.domain || "—"))].sort((a, b) => b[1] - a[1]));
  const uzCounts = counter(DATA.flatMap(r => (r.uz.match(/[\p{L}][\p{L}\p{M}'’\-]*/gu) || [])
    .map(w => normUz(w)).filter(w => w.length > 1)));
  bars($("topUz"), [...uzCounts].sort((a, b) => b[1] - a[1]).slice(0, 15));
  const zhCounts = counter(DATA.flatMap(r => [...r.zh].filter(ch => /\p{Script=Han}/u.test(ch))));
  bars($("topZh"), [...zhCounts].sort((a, b) => b[1] - a[1]).slice(0, 15));
}

async function loadPublicStats(force = false) {
  if (!productionApi) return;
  if (publicStats && !force) {
    renderPublicStats();
    return;
  }
  const msg = $("statsMsg");
  if (msg) { msg.textContent = "Statistika yuklanmoqda…"; msg.className = "form-msg"; }
  try {
    const response = await apiRequest("/api/stats", { auth: false });
    publicStats = response.stats || {};
    renderPublicStats();
    if (msg) { msg.textContent = "Serverdagi tasdiqlangan korpus bo‘yicha yangilangan statistika."; msg.className = "form-msg ok"; }
  } catch (error) {
    if (msg) { msg.textContent = `Statistikani yuklab bo‘lmadi: ${error.message}`; msg.className = "form-msg err"; }
    $("statCards").innerHTML = "";
    $("byLevel").innerHTML = "";
    $("byGenre").innerHTML = "";
  }
}

function renderPublicStats() {
  const s = publicStats || {};
  const count = value => value == null ? "—" : Number(value).toLocaleString();
  $("statCards").innerHTML = [
    [s.total_approved, "Tasdiqlangan juftliklar"],
    [s.checked, "Tekshirilgan juftliklar"],
    [s.with_audio, "Ovozli juftliklar"],
    [s.total_pending, "Kutilayotgan hissalar"],
  ].map(([n, label]) => `<div class="stat-card"><div class="num">${esc(count(n))}</div><div class="lbl">${esc(label)}</div></div>`).join("");
  const levelEntries = Object.entries(s.by_hsk || {}).sort((a, b) => b[1] - a[1]);
  const domainEntries = Object.entries(s.by_domain || {}).sort((a, b) => b[1] - a[1]);
  bars($("byLevel"), levelEntries);
  bars($("byGenre"), domainEntries);
  $("topUzBlock").hidden = true;
  $("topZhBlock").hidden = true;
  $("homePairCount").textContent = count(s.total_approved);
}

/* ---------- data loading ---------- */
function mapSupaRow(r) {
  return {
    id: r.id, uid: "s-" + r.id, zh: r.zh || "", zh_seg: r.zh_seg || "",
    pinyin: r.pinyin || "", uz: r.uz || "", hsk: r.hsk, domain: r.domain || "",
    source: r.source || "", license: r.license || "", checked: Boolean(r.reviewed_by),
    audio: r.reviewed_by ? null : `audio/uzhz-${String(r.id).padStart(6, "0")}.mp3`,
    target_word: "", status: r.status,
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
    els.genre.innerHTML = '<option value="">Barcha sohalar</option>'
      + [...$("fGenre").options].map(option => `<option value="${esc(option.value)}">${esc(option.textContent)}</option>`).join("");
    await loadPublicStats(force);
    render();
    return;
  }
  let loaded = false;
  dataError = "";
  if (supabase && currentUser) {
    try {
      const { data, error } = await supabase.from("pairs").select("*")
        .eq("status", "approved").order("id");
      if (!error && data) { DATA = data.map(mapSupaRow); loaded = true; }
    } catch { /* fall back to demo data below */ }
  }
  if (!loaded) {
    try {
      const response = await fetch("data.json");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const rows = await response.json();
      if (!Array.isArray(rows)) throw new Error("Noto‘g‘ri ma’lumot formati");
      DATA = rows;
    } catch {
      DATA = [];
      dataError = "data.json yuklanmadi";
    }
    for (const rec of localAdditions()) {
      DATA.push({
        id: DATA.length + 1, uid: "local", zh: rec.text_x, zh_seg: segmentZh(rec.text_x || ""),
        pinyin: "", uz: rec.text_y, hsk: null, domain: rec.genre, source: rec.source,
        license: "Foydalanuvchi qo‘shgan (brauzerda)", checked: false, audio: null,
        target_word: "", local_pending: true,
      });
    }
  }
  DATA.forEach((r, i) => { if (!r.uid || String(r.uid).startsWith("local")) r.id = i + 1; });
  dataLoaded = true;
  const genres = [...new Set(DATA.map(r => r.domain).filter(Boolean))].sort();
  els.genre.innerHTML = '<option value="">Barcha sohalar</option>'
    + genres.map(g => `<option>${esc(g)}</option>`).join("");
  render(); renderStats();
}

/* ---------- contributions ---------- */
function statusBadge(st) {
  const label = st === "approved" ? "Tasdiqlandi" : st === "rejected" ? "Rad etildi" : "Kutilmoqda";
  return `<span class="tag st-${esc(st || "pending")}">${label}</span>`;
}
function pairCard(r, retryIndex = null) {
  return `
  <article class="pair pending-card">
    <div class="cols">
      <div class="col zh-col"><div class="lang zh">Xitoycha (X)</div>
        <div class="maintext">${esc(r.zh)}</div>
        ${r.pinyin ? `<div class="pinyin">${esc(r.pinyin)}</div>` : ""}
      </div>
      <div class="col uz-col"><div class="lang uz">O‘zbekcha (Y)</div>
        <div class="maintext">${esc(r.uz)}</div>
      </div>
    </div>
    <div class="meta">
      <span>Manba: ${esc(r.source)}</span><span class="tag">${esc(r.domain || "")}</span>
      ${statusBadge(r.status)}
      ${r.created_at ? `<span class="tag">${esc(String(r.created_at).replace("T", " ").slice(0, 16))}</span>` : ""}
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
    $("fHsk").value = record.hsk || "";
    $("fGenre").value = record.domain || "";
    $("fSource").value = record.source || "";
    showView("add");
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
      const items = response.contributions || [];
      updatePager("minePrev", "mineNext", "minePageInfo", response.pagination);
      setMsg("mineMsg", "");
      renderContributionItems(list, items);
    } catch (error) {
      setMsg("mineMsg", `Hissalarni olib bo‘lmadi: ${error.message}`, "err");
      list.innerHTML = '<div class="empty">Qayta urinish uchun bo‘limga qayta kiring.</div>';
    }
  } else if (supabase && currentUser) {
    setMsg("mineMsg", "Yuklanmoqda…");
    const { data, error } = await supabase.from("pairs").select("*")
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
      const items = d.contributions || [];
      renderContributionItems(list, items);
    } catch (e) { setMsg("mineMsg", "Xato: " + e.message, "err"); }
  } else {
    const items = localAdditions();
    setMsg("mineMsg", items.length ? "Demo rejim: bu yozuvlar faqat shu brauzerda (admin ularni ko‘rmaydi)." : "");
    list.innerHTML = items.length
      ? items.map(rec => pairCard({ zh: rec.text_x, uz: rec.text_y, pinyin: "", domain: rec.genre, source: rec.source, status: "pending" })).join("")
      : '<div class="empty">Hali hissa yubormagansiz.</div>';
  }
}

async function renderAdmin() {
  if (productionApi) {
    if (profile?.role !== "admin") return;
    document.querySelectorAll("[data-admin-panel]").forEach(panel => {
      panel.hidden = panel.dataset.adminPanel !== adminSection;
    });
    document.querySelectorAll("[data-admin-view]").forEach(button => {
      button.classList.toggle("active", button.dataset.adminView === adminSection);
    });
    return renderProductionAdmin();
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
      pairCard({ zh: rec.zh_hans, uz: rec.uz, pinyin: rec.pinyin, domain: rec.domain, source: rec.source_text, status: "pending", created_at: rec.submitted_at })
      + `<div class="admin-act" data-id="${esc(rec.pending_id)}"><input class="reject-reason-in" placeholder="Rad etish sababi"><button type="button" class="approve">✓ Tasdiqlash</button><button type="button" class="reject">Rad etish</button></div>`).join("");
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
  if (!supabase || profile?.role !== "admin") return;
  setMsg("spAdminMsg", "Yuklanmoqda…");
  const { data, error } = await supabase.from("pairs").select("*")
    .eq("status", "pending").order("created_at", { ascending: true });
  if (error) { setMsg("spAdminMsg", "Xato: " + error.message, "err"); return; }
  setMsg("spAdminMsg", "");
  if (!data.length) {
    list.innerHTML = '<div class="empty">Kutilayotgan hissalar yo‘q.</div>';
    return;
  }
  list.innerHTML = data.map(r => `
    ${pairCard(r)}
    <div class="admin-act" data-id="${r.id}">
      <input class="reject-reason-in" placeholder="Rad etish sababi (tasdiqlashda shart emas)">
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

async function renderProductionAdmin() {
  const listId = adminSection === "queue" ? "spAdminList"
    : adminSection === "pairs" ? "adminPairsList"
      : adminSection === "users" ? "adminUsersList" : "";
  setMsg("spAdminMsg", "Ma’lumotlar yuklanmoqda…");
  try {
    if (adminSection === "queue") {
      const response = await apiRequest(`/api/admin/pending?page=${adminPage}&limit=${PAGE}`);
      const items = response.pending || [];
      updatePager("adminPrev", "adminNext", "adminPageInfo", response.pagination);
      renderAdminPairList($(listId), items, true);
    } else if (adminSection === "pairs") {
      const params = new URLSearchParams({ page: String(pairsPage), limit: String(PAGE), sort: "-id" });
      if ($("adminStatus").value) params.set("status", $("adminStatus").value);
      if ($("adminQuery").value.trim()) params.set("q", $("adminQuery").value.trim());
      const response = await apiRequest(`/api/admin/pairs?${params}`);
      updatePager("pairsPrev", "pairsNext", "pairsPageInfo", response.pagination);
      renderAdminPairList($("adminPairsList"), response.pairs || [], true);
    } else if (adminSection === "users") {
      const response = await apiRequest(`/api/admin/users?page=${usersPage}&limit=${PAGE}`);
      updatePager("usersPrev", "usersNext", "usersPageInfo", response.pagination);
      renderAdminUsers(response.users || []);
    } else {
      const response = await apiRequest("/api/admin/stats");
      renderAdminStats(response.stats || {});
    }
    setMsg("spAdminMsg", "");
  } catch (error) {
    setMsg("spAdminMsg", `Admin ma’lumotlarini yuklab bo‘lmadi: ${error.message}`, "err");
    if (listId) $(listId).innerHTML = '<div class="empty">Ma’lumotni qayta yuklash uchun bo‘limni qayta tanlang.</div>';
  }
}

function renderAdminPairList(list, items, actions) {
  if (!items.length) {
    list.innerHTML = '<div class="empty">Bu bo‘limda yozuv topilmadi.</div>';
    return;
  }
  list.innerHTML = items.map(record => `
    ${pairCard(record)}
    ${actions && record.status === "pending" ? `<div class="admin-act" data-id="${Number(record.id)}">
      <label class="sr-only" for="reject-${Number(record.id)}">Rad etish sababi</label>
      <input id="reject-${Number(record.id)}" class="reject-reason-in" placeholder="Rad etish sababi (majburiy)">
      <button type="button" class="approve">✓ Tasdiqlash</button>
      <button type="button" class="reject">Rad etish</button>
    </div>` : ""}`).join("");
  list.querySelectorAll(".admin-act").forEach(box => {
    const id = Number(box.dataset.id);
    box.querySelector(".approve").addEventListener("click", () => actProductionAdmin(id, "approve"));
    box.querySelector(".reject").addEventListener("click", () => {
      const reason = box.querySelector(".reject-reason-in").value.trim();
      if (!reason) { setMsg("spAdminMsg", "Rad etish uchun sabab yozing.", "err"); return; }
      actProductionAdmin(id, "reject", reason);
    });
  });
}

function renderAdminUsers(users) {
  $("adminUsersList").innerHTML = users.length ? users.map(user => `
    <article class="admin-user">
      <div><strong>${esc(user.name || "Ism ko‘rsatilmagan")}</strong><span>${esc(user.email || "")}</span></div>
      <span>${esc(user.occupation || "Kasbi ko‘rsatilmagan")}</span>
      <span class="tag">${esc(user.role || "user")}</span>
      <time>${esc(user.created_at ? String(user.created_at).slice(0, 10) : "")}</time>
    </article>`).join("") : '<div class="empty">Foydalanuvchilar topilmadi.</div>';
}

function renderAdminStats(stats) {
  $("adminStatsCards").innerHTML = [
    [stats.pending, "Kutilmoqda"],
    [stats.approved, "Tasdiqlangan"],
    [stats.rejected, "Rad etilgan"],
    [stats.checked, "Tekshirilgan"],
    [stats.users, "Foydalanuvchilar"],
    [stats.admins, "Administratorlar"],
  ].map(([value, label]) => `<div class="stat-card"><div class="num">${value == null ? "—" : Number(value).toLocaleString()}</div><div class="lbl">${esc(label)}</div></div>`).join("");
}

async function actProductionAdmin(id, action, reason = "") {
  const box = document.querySelector(`.admin-act[data-id="${id}"]`);
  box?.querySelectorAll("button").forEach(button => { button.disabled = true; });
  try {
    await apiRequest(`/api/admin/pairs/${id}/${action}`, {
      method: "POST",
      ...(action === "reject" ? { body: { reject_reason: reason } } : {}),
    });
    setMsg("spAdminMsg", action === "approve" ? "Tasdiqlandi — juftlik qidiruvga qo‘shildi." : "Hissa rad etildi.", "ok");
    if (action === "approve") {
      apiRows = null;
      apiSearchKey = "";
      if (currentView === "search") render();
    }
    await loadPublicStats(true);
    await renderProductionAdmin();
    if (action === "approve") setMsg("spAdminMsg", "Tasdiqlandi — juftlik qidiruvga qo‘shildi.", "ok");
    else setMsg("spAdminMsg", "Hissa rad etildi.", "ok");
  } catch (error) {
    setMsg("spAdminMsg", `Amal bajarilmadi: ${error.message}`, "err");
    box?.querySelectorAll("button").forEach(button => { button.disabled = false; });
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
  const { error } = await supabase.from("pairs").update({
    status, reject_reason: status === "rejected" ? reason : null,
    reviewed_by: currentUser.id, reviewed_at: new Date().toISOString(),
  }).eq("id", id);
  if (error) { setMsg("spAdminMsg", "Xato: " + error.message, "err"); return; }
  setMsg("spAdminMsg", status === "approved" ? "Tasdiqlandi — gap korpusga qo‘shildi." : "Rad etildi.", "ok");
  await loadData(true);
  renderAdmin(); renderMine();
}

async function submitPair(e) {
  e.preventDefault();
  const zh = $("fZh").value.trim(), uz = $("fUz").value.trim();
  const pin = $("fPin").value.trim(), src = $("fSource").value.trim();
  const genre = $("fGenre").value;
  const hskVal = $("fHsk").value ? +$("fHsk").value : null;
  if (!/[\u4e00-\u9fff]/.test(zh)) { setMsg("fMsg", "Xitoycha gapda iyeroglif topilmadi.", "err"); return; }
  const normKey = s => (s || "").replace(/[\s，。？！、；：,.?!;:]/g, "");
  if (!productionApi && DATA.some(r => normKey(r.zh) === normKey(zh))) {
    setMsg("fMsg", "Bunday gap korpusda allaqachon bor.", "err"); return;
  }
  const zh_seg = segmentZh(zh);
  const btn = $("fSubmit");
  btn.disabled = true;
  try {
    if (productionApi && !currentUser) { showView("login"); return; }
    if (productionApi && currentUser) {
      await apiRequest("/api/pairs", {
        method: "POST",
        body: { zh, uz, pinyin: pin, hsk: hskVal, domain: genre, source: src, license: "CC BY 4.0" },
      });
      setMsg("fMsg", "Yuborildi. Hissa kutilayotganlar safiga qo‘shildi; holatini “Mening hissalarim”da kuzating.", "ok");
      $("addForm").reset();
      minePage = 1;
      loadPublicStats(true);
      renderMine();
      return;
    }
    if (supabase && currentUser) {
      const { error } = await supabase.from("pairs").insert({
        zh, zh_seg, pinyin: pin, uz, hsk: hskVal, domain: genre, source: src,
        license: "CC BY 4.0", status: "pending", submitted_by: currentUser.id,
      });
      if (error) throw new Error(error.code === "23505"
        ? "Bunday gap navbatda yoki korpusda allaqachon bor." : error.message);
      setMsg("fMsg", "Yuborildi! Admin tekshiruvidan keyin korpusga qo‘shiladi. Holatni “Mening hissalarim”da ko‘ring.", "ok");
      $("addForm").reset();
      btn.disabled = false;
      renderMine();
      return;
    }
    if (supabase && !currentUser) { showView("login"); return; }

    const resp = await fetch("/api/pairs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text_x: zh, text_y: uz, pinyin: pin, source: src, genre }),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.status === 409) { setMsg("fMsg", data.error || "Bunday gap allaqachon bor.", "err"); btn.disabled = false; return; }
    if (resp.status === 401) { setMsg("fMsg", data.error || "Avval tizimga kiring.", "err"); btn.disabled = false; showView("login"); return; }
    if (!resp.ok || !data.ok) throw new Error(data.error || "Server xatosi");
    if (data.status === "pending") {
      setMsg("fMsg", "Yuborildi! Yozuv admin tekshiruviga o‘tdi (pending). Admin tasdiqlagach korpusga qo‘shiladi.", "ok");
    } else if (data.record) {
      DATA.push(data.record);
      setMsg("fMsg", "Qo‘shildi.", "ok");
      renderStats();
    }
    $("addForm").reset();
    page = 0; render();
  } catch (err) {
    if (productionApi || supabase || localApi) {
      const message = err.status === 401
        ? "Sessiya tugagan. Qayta kiring va yuborishni takrorlang."
        : err.message || "Server xatosi. Qayta urinib ko‘ring.";
      setMsg("fMsg", message, "err");
      if (err.status === 401) showView("login");
      return;
    }
    const saved = localAdditions();
    saved.push({ text_x: zh, text_y: uz, genre, source: src });
    try { localStorage.setItem(LS_KEY, JSON.stringify(saved)); } catch {}
    DATA.push({
      id: DATA.length + 1, uid: "local-" + saved.length, zh, zh_seg, pinyin: pin, uz,
      hsk: hskVal, domain: genre, source: src, license: "Foydalanuvchi hissasi (brauzerda)",
      checked: false, audio: null, target_word: "", local_pending: true,
    });
    setMsg("fMsg", "Server API topilmadi — yozuv faqat shu brauzerda qoldi va admin uni ko‘rmaydi. "
      + "Admin paneliga tushishi uchun lokal server (scripts/server.py) orqali yuboring.", "err");
    $("addForm").reset();
    page = 0; render();
  } finally {
    btn.disabled = false;
  }
}

/* ---------- auth ---------- */
function uzError(msg) {
  const m = String(msg || "");
  if (/invalid login credentials/i.test(m)) return "Email yoki parol noto‘g‘ri.";
  if (/already registered/i.test(m)) return "Bu email allaqachon ro‘yxatdan o‘tgan. Kirishni sinab ko‘ring.";
  if (/at least|password/i.test(m) && /8|characters|length/i.test(m)) return "Parol kamida 8 belgi bo‘lsin.";
  if (/email.*confirm/i.test(m)) return "Tasdiqlash xabari emailingizga yuborildi — havolani bosing.";
  return m;
}
async function fetchProfile(user) {
  if (!supabase || !user) return null;
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  return data || null;
}
function fillProfile() {
  if (!currentUser) {
    $("pfEmail").textContent = SUPA_ON || localApi || productionApi ? "Kirishdan keyin ko‘rinadi" : "Demo rejim (hisob yo‘q)";
    return;
  }
  $("pfEmail").textContent = currentUser.email || "—";
  $("pfName").value = profile?.name || currentUser.name || "";
  $("pfOcc").value = profile?.occupation || currentUser.occupation || "";
}
async function logout() {
  if (supabase) await supabase.auth.signOut();
  else if (localApi) await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  else localStorage.removeItem(LS_SESSION);
  currentUser = null; profile = null; dataLoaded = false; DATA = [];
  setSessionUI();
  showView(AUTH_ON() ? "home" : "search");
  if (!AUTH_ON()) loadData(true);
}

$("loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("liEmail").value.trim().toLowerCase(), password = $("liPass").value;
  if (supabase) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setMsg("liMsg", uzError(error.message), "err");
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
    await loadData(); showView("search"); renderMine();
    return;
  }
  const user = demoUsers().find(u => u.email === email);
  if (!user || user.hash !== await sha256(user.salt + password)) {
    setMsg("liMsg", "Email yoki parol noto‘g‘ri. Demo rejimda avval ro‘yxatdan o‘ting.", "err");
    return;
  }
  localStorage.setItem(LS_SESSION, email);
  currentUser = { email: user.email, name: user.name, occupation: user.occupation, role: user.role || "user" };
  setSessionUI(); fillProfile(); showView("search"); renderMine();
});
$("forgotBtn").addEventListener("click", async () => {
  if (productionApi && !supabase) {
    setMsg("liMsg", "Parol tiklash uchun Supabase konfiguratsiyasi kerak.", "err");
    return;
  }
  if (localApi && !supabase) {
    setMsg("liMsg", "Lokal rejimda email yuborilmaydi — parolni sayt egasi (admin) tiklab beradi.", "err");
    return;
  }
  if (!supabase) { setMsg("liMsg", "Demo rejimda parol tiklash yo‘q — hisob faqat shu brauzerda, qayta ro‘yxatdan o‘ting.", "err"); return; }
  const email = $("liEmail").value.trim();
  if (!email) { setMsg("liMsg", "Avval emailingizni yozing.", "err"); return; }
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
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

  if (supabase) {
    const { data, error } = await supabase.auth.signUp({
      email, password: p1,
      options: { data: { name, occupation } },
    });
    if (error) { setMsg("rgMsg", uzError(error.message), "err"); return; }
    setMsg("rgMsg", data.session
      ? "Ro‘yxatdan o‘tdingiz va kirdingiz."
      : "Tasdiqlash xabari emailingizga yuborildi — havolani bosib kirishni yakunlang.", "ok");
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
    await loadData(); showView("search"); renderMine();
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
  setSessionUI(); fillProfile(); showView("search"); renderMine();
});
$("resetForm").addEventListener("submit", async e => {
  e.preventDefault();
  const p1 = $("rsPass").value, p2 = $("rsPass2").value;
  if (p1.length < 8) { setMsg("rsMsg", "Parol kamida 8 belgi bo‘lsin.", "err"); return; }
  if (p1 !== p2) { setMsg("rsMsg", "Parollar mos kelmadi.", "err"); return; }
  const { error } = await supabase.auth.updateUser({ password: p1 });
  setMsg("rsMsg", error ? uzError(error.message) : "Parol yangilandi.", error ? "err" : "ok");
  if (!error) setTimeout(() => showView("search"), 600);
});
$("profileForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!currentUser) { setMsg("pfMsg", "Avval tizimga kiring.", "err"); return; }
  const name = $("pfName").value.trim(), occupation = $("pfOcc").value || null;
  if (productionApi) {
    try {
      const response = await apiRequest("/api/auth/profile", {
        method: "PATCH", body: { name, occupation },
      });
      profile = response.profile || { ...profile, name, occupation };
    } catch (error) {
      setMsg("pfMsg", `Profilni saqlab bo‘lmadi: ${error.message}`, "err");
      return;
    }
  } else if (supabase) {
    const { error } = await supabase.from("profiles").update({ name, occupation }).eq("id", currentUser.id);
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
});
$("pfChangePass").addEventListener("click", async () => {
  if (!currentUser) { setMsg("pfMsg", "Avval tizimga kiring.", "err"); return; }
  const p1 = $("pfPass").value, p2 = $("pfPass2").value;
  if (p1.length < 8) { setMsg("pfMsg", "Parol kamida 8 belgi bo‘lsin.", "err"); return; }
  if (p1 !== p2) { setMsg("pfMsg", "Parollar mos kelmadi.", "err"); return; }
  if (supabase) {
    const { error } = await supabase.auth.updateUser({ password: p1 });
    setMsg("pfMsg", error ? uzError(error.message) : "Parol o‘zgartirildi.", error ? "err" : "ok");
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

/* ---------- downloads (TSV / TMX) ---------- */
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
    setMsg("downloadMsg", `Tasdiqlangan gaplar olinmoqda: ${all.length.toLocaleString()} / ${Number(first.pagination?.total || 0).toLocaleString()}`);
  }
  return all;
}

async function runExport(button, format) {
  button.disabled = true;
  setMsg("downloadMsg", "Yuklab olish uchun tasdiqlangan gaplar olinmoqda…");
  try {
    const rows = await exportRows();
    if (format === "json") {
      download("corpus.json", JSON.stringify(rows, null, 2), "application/json;charset=utf-8");
    } else if (format === "tsv") {
      const lines = ["id\tzh\tuz\tpinyin\thsk\tdomain\tsource\tlicense\tstatus\tchecked"];
      for (const r of rows) lines.push([r.id, r.zh, r.uz, r.pinyin, r.hsk ?? "", r.domain,
        r.source, r.license, r.status || "approved", r.checked ? "ha" : "yo‘q"].map(tsvCell).join("\t"));
      download("corpus.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
    } else {
      const x = s => esc(s).replace(/"/g, "&quot;");
      const tus = rows.map(r =>
        `<tu><tuv xml:lang="zh-CN"><seg>${x(r.zh)}</seg></tuv><tuv xml:lang="uz"><seg>${x(r.uz)}</seg></tuv></tu>`).join("");
      download("corpus.tmx",
        `<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4"><header creationtool="uz-zh-corpus" segtype="sentence" adminlang="uz" srclang="zh-CN" o-tmf="x" datatype="x" /><body>${tus}</body></tmx>`,
        "text/xml;charset=utf-8");
    }
    setMsg("downloadMsg", `${rows.length.toLocaleString()} ta tasdiqlangan gap tayyor.`, "ok");
  } catch (error) {
    setMsg("downloadMsg", `Yuklab olish bajarilmadi: ${error.message}`, "err");
  } finally {
    button.disabled = false;
  }
}

$("dlJson").addEventListener("click", event => runExport(event.currentTarget, "json"));
$("dlTsv").addEventListener("click", event => runExport(event.currentTarget, "tsv"));
$("dlTmx").addEventListener("click", event => runExport(event.currentTarget, "tmx"));

/* ---------- wiring ---------- */
document.querySelectorAll(".tabs button").forEach(btn =>
  btn.addEventListener("click", () => showView(btn.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(el => el.addEventListener("click", () => {
  if (el.dataset.goto === "soon") $("soonTitle").textContent = el.dataset.title || "Tez orada";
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
for (const el of [els.level, els.genre]) {
  el.addEventListener("input", () => { page = 0; render(); });
  el.addEventListener("change", () => { page = 0; render(); });
}
for (const el of [els.direction, els.whole, els.onlyChecked]) {
  el.addEventListener("change", () => { page = 0; render(); });
}
els.showPinyin.addEventListener("change", render);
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
let adminSearchDebounce;
$("adminQuery").addEventListener("input", () => {
  pairsPage = 1;
  clearTimeout(adminSearchDebounce);
  adminSearchDebounce = setTimeout(() => {
    if (adminSection === "pairs") renderAdmin();
  }, 250);
});

$("addForm").addEventListener("submit", submitPair);
const exampleCard = $("exampleCard");
if (exampleCard) exampleCard.addEventListener("click", () => {
  els.q.value = "学生";
  els.whole.checked = true;
  els.onlyChecked.checked = false;
  page = 0; showView("search"); render();
  document.querySelector(".controls").scrollIntoView({ behavior: "smooth" });
});

/* ---------- init ---------- */
fetch("hsk_words.json").then(r => r.json()).then(words => {
  wordSet = new Set(words);
  maxWordLen = Math.max(1, ...[...wordSet].map(w => w.length));
}).catch(() => {});

(async function init() {
  try {
    const response = await fetch("/api/health");
    const health = response.ok ? await response.json().catch(() => null) : null;
    productionApi = Boolean(health?.ok && health.mode === "production");
    localApi = Boolean(health?.ok && !productionApi);
  } catch {}

  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      currentUser = data.session?.user || null;
      if (currentUser) profile = await fetchProfile(currentUser);
    } catch {}
    supabase.auth.onAuthStateChange(async (event, session) => {
      currentUser = session?.user || null;
      profile = currentUser ? await fetchProfile(currentUser) : null;
      setSessionUI();
      fillProfile();
      if (event === "SIGNED_OUT") {
        dataLoaded = false; DATA = []; apiRows = null; apiSearchKey = ""; publicStats = null;
        minePage = 1;
        showView("home");
      }
      if (currentUser) {
        if (event === "PASSWORD_RECOVERY") showView("reset");
        else if (["home", "login", "register"].includes(currentView)) showView("search");
        renderMine();
        if (profile?.role === "admin") renderAdmin();
      }
    });
    setSessionUI(true);
    fillProfile();
    await loadData();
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
    setSessionUI(true);
    fillProfile();
    await loadData();
  } else if (productionApi) {
    setSessionUI(true);
    $("authNotice").hidden = false;
    $("authNotice").textContent = "Autentifikatsiya sozlanmagan. Tizimga kirish uchun Supabase URL va public anon kalit kerak.";
    fillProfile();
    await loadData();
  } else {
    const demo = demoSessionUser();
    if (demo) currentUser = { email: demo.email, name: demo.name, occupation: demo.occupation, role: demo.role || "user" };
    setSessionUI(true);
    fillProfile();
    await loadData();
  }
})();
