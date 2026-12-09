"use strict";
const PAGE = 50;
const LS_KEY = "corpus_local_additions";
const APP_VIEWS = ["search", "stats", "add", "mine", "admin", "profile"];
let DATA = [], page = 0, currentAudio = null, currentView = "search";
let currentUser = null, profile = null, dataLoaded = false;
let wordSet = new Set(), maxWordLen = 1;

/* ---------- Supabase (optional; empty config = demo mode) ---------- */
let supabase = null;
try {
  if (window.SUPABASE_URL && window.SUPABASE_ANON_KEY && window.supabase?.createClient) {
    supabase = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
  }
} catch { supabase = null; }
const SUPA_ON = Boolean(supabase);
let localApi = false;
const AUTH_ON = () => SUPA_ON || localApi;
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
  if (gated() && APP_VIEWS.includes(name)) {
    name = "login";
    setTimeout(() => setMsg("liMsg", "Davom etish uchun avval tizimga kiring.", "err"), 0);
  }
  if (name === "admin" && !(profile?.role === "admin" || currentUser?.role === "admin")) name = "mine";
  currentView = name;
  document.querySelectorAll(".tabs button").forEach(b =>
    b.classList.toggle("active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== "view-" + name);
  if (name === "stats") renderStats();
  if (name === "mine") renderMine();
  if (name === "admin") renderAdmin();
  window.scrollTo({ top: 0 });
}
function setMsg(id, text, cls) { const m = $(id); if (m) { m.textContent = text || ""; m.className = "form-msg " + (cls || ""); } }

function setSessionUI(initial = false) {
  const isAdmin = (SUPA_ON && profile?.role === "admin") || (localApi && currentUser?.role === "admin");
  $("authGuest").hidden = !!currentUser;
  $("authUser").hidden = !currentUser;
  $("appTabs").hidden = gated();
  $("tabAdmin").hidden = !isAdmin;
  const notice = $("authNotice");
  if (notice) {
    notice.hidden = SUPA_ON;
    notice.textContent = localApi
      ? "Lokal server rejimi: hisoblar shu kompyuterda (data/users.json) saqlanadi. Birinchi ro‘yxatdan o‘tgan foydalanuvchi admin bo‘ladi."
      : "Demo rejim (statik sayt): hisob faqat shu brauzerda saqlanadi va boshqa qurilmada ishlamaydi. Jonli hisoblar uchun Supabase ulanishi kerak (README).";
  }
  if (currentUser) $("authUserName").textContent = currentUser.name || profile?.name || currentUser.email || "";
  if (gated()) {
    els.stats.textContent = "Mehmon rejimi — qidiruv uchun kiring yoki ro‘yxatdan o‘ting";
    if (initial) showView("intro");
  } else if (initial) {
    showView("search");
  }
}

/* ---------- search view ---------- */
function render() {
  const rows = filtered();
  const q = els.q.value.trim();
  const whole = els.whole.checked;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  page = Math.min(page, pages - 1);
  els.stats.textContent = gated()
    ? "Mehmon rejimi — qidiruv uchun kiring yoki ro‘yxatdan o‘ting"
    : `Jami ${DATA.length.toLocaleString()} gap juftligi — ko‘rsatilmoqda ${rows.length.toLocaleString()}`;
  els.pageInfo.textContent = `Sahifa ${page + 1} / ${pages}`;
  els.prev.disabled = page === 0;
  els.next.disabled = page >= pages - 1;

  if (!rows.length) {
    els.list.innerHTML = `<div class="empty">${els.onlyChecked.checked && DATA.length
      ? "Tekshirilgan yozuvlar hali yo‘q (import qilingan gaplar tekshirilmagan)."
      : "Hech narsa topilmadi. Qidiruvni o‘zgartiring."}</div>`;
    return;
  }

  const zhLeft = els.direction.value === "zh-uz";
  els.list.innerHTML = rows.slice(page * PAGE, page * PAGE + PAGE).map(r => {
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
        ${r.audio ? `<button class="play" data-audio="${esc(r.audio)}">▶ Tinglash</button>` : ""}
      </div>
    </article>`;
  }).join("");

  els.list.querySelectorAll(".play").forEach(btn => btn.addEventListener("click", () => {
    if (currentAudio) currentAudio.pause();
    const path = btn.dataset.audio;
    const a = new Audio("../" + path);
    let triedRaw = false;
    const fallback = () => {  // Vercel deploymentida audio GitHub'dan oqim qilinadi (155 MB limitdan katta)
      if (triedRaw) return;
      triedRaw = true;
      a.src = "https://raw.githubusercontent.com/abdumahkamoripov5-ui/ozbek-xitoy-korpusi/main/" + path;
      a.play().catch(() => {});
    };
    a.addEventListener("error", fallback);
    a.play().catch(fallback);
    currentAudio = a;
  }));
}

/* ---------- stats view ---------- */
function bars(el, entries) {
  const max = entries.length ? entries[0][1] : 1;
  el.innerHTML = entries.map(([label, n]) => `
    <div class="bar-row"><span>${esc(label)}</span>
    <span class="bar"><i style="width:${Math.round(n / max * 100)}%"></i></span>
    <span class="cnt">${n.toLocaleString()}</span></div>`).join("")
    || '<p class="hint">Ma’lumot yo‘q</p>';
}
function counter(items) { const m = new Map(); for (const x of items) m.set(x, (m.get(x) || 0) + 1); return m; }

function renderStats() {
  if (!DATA.length) return;
  const withAudio = DATA.filter(r => r.audio).length;
  const targetWords = new Set(DATA.map(r => r.target_word).filter(Boolean));
  const words = targetWords.size
    ? targetWords.size
    : new Set(DATA.flatMap(r => (r.zh_seg || "").split(/\s+/).filter(Boolean))).size;
  const avg = words ? (DATA.length / words).toFixed(1).replace(".", ",") : "0";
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
  let loaded = false;
  if (supabase && currentUser) {
    try {
      const { data, error } = await supabase.from("pairs").select("*")
        .eq("status", "approved").order("id");
      if (!error && data) { DATA = data.map(mapSupaRow); loaded = true; }
    } catch { /* fall back to demo data below */ }
  }
  if (!loaded) {
    const rows = await fetch("data.json").then(r => r.json()).catch(() => []);
    DATA = rows;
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
function pairCard(r) {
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
  </article>`;
}

async function renderMine() {
  const list = $("mineList");
  if (!list) return;
  if (supabase && currentUser) {
    setMsg("mineMsg", "Yuklanmoqda…");
    const { data, error } = await supabase.from("pairs").select("*")
      .eq("submitted_by", currentUser.id).order("created_at", { ascending: false });
    if (error) { setMsg("mineMsg", "Xato: " + error.message, "err"); return; }
    setMsg("mineMsg", "");
    list.innerHTML = data.length ? data.map(pairCard).join("")
      : '<div class="empty">Hali hissa yubormagansiz. “Gap qo‘shish”dan birinchi juftlikni yuboring.</div>';
  } else if (localApi && currentUser) {
    setMsg("mineMsg", "Yuklanmoqda…");
    try {
      const r = await fetch("/api/my/contributions");
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Xato");
      setMsg("mineMsg", "");
      const items = d.contributions || [];
      list.innerHTML = items.length ? items.map(pairCard).join("")
        : '<div class="empty">Hali hissa yubormagansiz. “Gap qo‘shish”dan birinchi juftlikni yuboring.</div>';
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
  if (DATA.some(r => normKey(r.zh) === normKey(zh))) {
    setMsg("fMsg", "Bunday gap korpusda allaqachon bor.", "err"); return;
  }
  const zh_seg = segmentZh(zh);
  const btn = $("fSubmit");
  btn.disabled = true;
  try {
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
  }
  btn.disabled = false;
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
    $("pfEmail").textContent = SUPA_ON || localApi ? "Kirishdan keyin ko‘rinadi" : "Demo rejim (hisob yo‘q)";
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
  showView(AUTH_ON() ? "intro" : "search");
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
  if (supabase) {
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
  setMsg("pfMsg", "Saqlanadi.", "ok");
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

$("dlTsv").addEventListener("click", () => {
  const lines = ["id\tzh\tuz\tpinyin\thsk\tdomain\tsource\tlicense\tstatus\tchecked"];
  for (const r of DATA) lines.push([r.id, r.zh, r.uz, r.pinyin, r.hsk ?? "", r.domain,
    r.source, r.license, r.status || "approved", r.checked ? "ha" : "yo‘q"].map(tsvCell).join("\t"));
  download("corpus.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
});
$("dlTmx").addEventListener("click", () => {
  const x = s => esc(s).replace(/"/g, "&quot;");
  const tus = DATA.map(r =>
    `<tu><tuv xml:lang="zh-CN"><seg>${x(r.zh)}</seg></tuv><tuv xml:lang="uz"><seg>${x(r.uz)}</seg></tuv></tu>`).join("");
  download("corpus.tmx",
    `<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4"><header creationtool="uz-zh-corpus" segtype="sentence" adminlang="uz" srclang="zh-CN" o-tmf="x" datatype="x" /><body>${tus}</body></tmx>`,
    "text/xml;charset=utf-8");
});

/* ---------- wiring ---------- */
document.querySelectorAll(".tabs button").forEach(btn =>
  btn.addEventListener("click", () => showView(btn.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(el => el.addEventListener("click", () => {
  if (el.dataset.goto === "soon") $("soonTitle").textContent = el.dataset.title || "Tez orada";
  showView(el.dataset.goto);
  if (el.dataset.goto === "search") setTimeout(() => els.q.focus(), 50);
}));
for (const el of [els.q, els.level, els.genre, els.direction]) {
  el.addEventListener("input", () => { page = 0; render(); });
  el.addEventListener("change", () => { page = 0; render(); });
}
els.whole.addEventListener("change", () => { page = 0; render(); });
els.onlyChecked.addEventListener("change", () => { page = 0; render(); });
els.showPinyin.addEventListener("change", render);
els.prev.addEventListener("click", () => { page--; render(); window.scrollTo({ top: 0 }); });
els.next.addEventListener("click", () => { page++; render(); window.scrollTo({ top: 0 }); });
$("addForm").addEventListener("submit", submitPair);
const exampleCard = $("exampleCard");
if (exampleCard) exampleCard.addEventListener("click", () => {
  els.q.value = "学生";
  els.whole.checked = true;
  els.onlyChecked.checked = false;
  page = 0; render();
  document.querySelector(".controls").scrollIntoView({ behavior: "smooth" });
});

/* ---------- init ---------- */
fetch("hsk_words.json").then(r => r.json()).then(words => {
  wordSet = new Set(words);
  maxWordLen = Math.max(1, ...[...wordSet].map(w => w.length));
}).catch(() => {});

(async function init() {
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
      if (event === "SIGNED_OUT") { dataLoaded = false; DATA = []; }
      if (currentUser) {
        await loadData();
        if (event === "PASSWORD_RECOVERY") showView("reset");
        else if (["intro", "login", "register"].includes(currentView)) showView("search");
        renderMine();
        if (profile?.role === "admin") renderAdmin();
      }
    });
    setSessionUI(true);
  } else {
    try {
      const r = await fetch("/api/health");
      const j = r.ok ? await r.json().catch(() => null) : null;
      localApi = Boolean(j?.ok);
    } catch {}
    if (localApi) {
      try {
        const r = await fetch("/api/auth/me");
        if (r.ok) { const d = await r.json().catch(() => ({})); currentUser = d.user || null; }
      } catch {}
      setSessionUI(true);
      fillProfile();
      if (currentUser) await loadData();
    } else {
      const demo = demoSessionUser();
      if (demo) currentUser = { email: demo.email, name: demo.name, occupation: demo.occupation, role: demo.role || "user" };
      setSessionUI(true);
      fillProfile();
      await loadData();
    }
  }
})();
