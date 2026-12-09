"use strict";
const PAGE = 50;
const LS_KEY = "corpus_local_additions";
let DATA = [], page = 0, currentAudio = null;

const $ = id => document.getElementById(id);
const els = {
  q: $("q"), level: $("level"), genre: $("genre"), direction: $("direction"), whole: $("whole"),
  showPinyin: $("showPinyin"), list: $("list"), stats: $("stats"), pageInfo: $("pageInfo"),
  prev: $("prev"), next: $("next"),
};

/* ---------- helpers ---------- */
function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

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

function uzTokens(s) {
  return s.toLowerCase().split(/[\s,.;:!?()«»"“”]+/u).filter(Boolean);
}

function matches(r, qRaw, whole) {
  if (!qRaw) return true;
  const q = qRaw.toLowerCase();
  if (!whole) {
    return [r.text_x, r.text_y, r.pinyin, r.target_word].some(v => (v || "").toLowerCase().includes(q));
  }
  if ((r.text_x || "").toLowerCase().includes(q)) return true;          // Chinese: substring = word present
  if ((r.pinyin || "").toLowerCase().split(/\s+/).includes(q)) return true;
  return uzTokens(r.text_y || "").includes(q);                          // Uzbek: exact token
}

function filtered() {
  const q = els.q.value.trim();
  return DATA.filter(r =>
    (!els.level.value || r.hsk_level === +els.level.value) &&
    (!els.genre.value || r.genre === els.genre.value) &&
    matches(r, q, els.whole.checked));
}

/* ---------- search view ---------- */
function render() {
  const rows = filtered();
  const q = els.q.value.trim();
  const whole = els.whole.checked;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  page = Math.min(page, pages - 1);
  els.stats.textContent = `Jami ${DATA.length.toLocaleString()} gap juftligi — ko‘rsatilmoqda ${rows.length.toLocaleString()}`;
  els.pageInfo.textContent = `Sahifa ${page + 1} / ${pages}`;
  els.prev.disabled = page === 0;
  els.next.disabled = page >= pages - 1;

  if (!rows.length) { els.list.innerHTML = '<div class="empty">Hech narsa topilmadi. Qidiruvni o‘zgartiring.</div>'; return; }

  const zhLeft = els.direction.value === "zh-uz";
  els.list.innerHTML = rows.slice(page * PAGE, page * PAGE + PAGE).map(r => {
    const left = zhLeft
      ? { lang: "Xitoycha (X)", text: r.text_x, kind: "zh", pinyin: r.pinyin }
      : { lang: "O‘zbekcha (Y)", text: r.text_y, kind: "uz", pinyin: "" };
    const right = zhLeft
      ? { lang: "O‘zbekcha (Y)", text: r.text_y, kind: "uz", pinyin: "" }
      : { lang: "Xitoycha (X)", text: r.text_x, kind: "zh", pinyin: r.pinyin };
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
        <span class="tag">#${r.id}</span>
        <span>Manba: ${esc(r.source)}</span>
        <span class="tag">${esc(r.genre)}</span>
        ${r.hsk_level ? `<span class="tag">HSK ${r.hsk_level}</span>` : ""}
        ${r.target_word ? `<span class="tag">so‘z: ${esc(r.target_word)}</span>` : ""}
        <span class="tag">${r.checked ? "✓ tekshirilgan" : "tekshirilmagan"}</span>${r.local_pending ? '<span class="tag">Tekshiruvda (faqat bu brauzerda)</span>' : ""}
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
function bars(el, entries, total) {
  const max = entries.length ? entries[0][1] : 1;
  el.innerHTML = entries.map(([label, n]) => `
    <div class="bar-row"><span>${esc(label)}</span>
    <span class="bar"><i style="width:${Math.round(n / max * 100)}%"></i></span>
    <span class="cnt">${n.toLocaleString()}</span></div>`).join("")
    || '<p class="hint">Ma’lumot yo‘q</p>';
}
function counter(items) { const m = new Map(); for (const x of items) m.set(x, (m.get(x) || 0) + 1); return m; }

function renderStats() {
  const withAudio = DATA.filter(r => r.audio).length;
  const checked = DATA.filter(r => r.checked).length;
  const words = new Set(DATA.map(r => r.target_word).filter(Boolean)).size;
  $("statCards").innerHTML = [
    [DATA.length, "gap juftliklari"],
    [words, "noyob HSK so‘zlari"],
    [withAudio, "ovozli gaplar"],
    [checked, "tekshirilgan gaplar"],
  ].map(([n, l]) => `<div class="stat-card"><div class="num">${n.toLocaleString()}</div><div class="lbl">${l}</div></div>`).join("");

  const byLevel = counter(DATA.map(r => r.hsk_level ? `HSK ${r.hsk_level}` : "Darajasiz"));
  bars($("byLevel"), [...byLevel].sort((a, b) => a[0].localeCompare(b[0])), DATA.length);

  const byGenre = counter(DATA.map(r => r.genre || "—"));
  bars($("byGenre"), [...byGenre].sort((a, b) => b[1] - a[1]), DATA.length);

  const uzCounts = counter(DATA.flatMap(r => (r.text_y.match(/[\p{L}][\p{L}\p{M}'’\-]*/gu) || [])
    .map(w => w.toLowerCase()).filter(w => w.length > 1)));
  bars($("topUz"), [...uzCounts].sort((a, b) => b[1] - a[1]).slice(0, 15), DATA.length);

  const zhCounts = counter(DATA.flatMap(r => [...r.text_x].filter(ch => /\p{Script=Han}/u.test(ch))));
  bars($("topZh"), [...zhCounts].sort((a, b) => b[1] - a[1]).slice(0, 15), DATA.length);
}

/* ---------- add form ---------- */
function setMsg(text, cls) { const m = $("fMsg"); m.textContent = text; m.className = "form-msg " + (cls || ""); }

function localAdditions() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || "[]"); } catch { return []; }
}

async function submitPair(e) {
  e.preventDefault();
  const rec = {
    text_x: $("fZh").value.trim(), text_y: $("fUz").value.trim(),
    source: $("fSource").value.trim(), genre: $("fGenre").value,
  };
  const btn = $("fSubmit");
  btn.disabled = true;
  try {
    const resp = await fetch("/api/pairs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(rec),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data.ok) throw new Error(data.error || "Server xatosi");
    if (data.status === "pending") {
      setMsg("Yuborildi! Yozuv admin tekshiruviga o‘tdi (pending). Admin tasdiqlagach korpusga qo‘shiladi.", "ok");
    } else if (data.record) {
      DATA.push(data.record);
      DATA.forEach((r, i) => r.id = i + 1);
      setMsg("Qo‘shildi (checked=false).", "ok");
      renderStats();
    }
    $("addForm").reset();
    page = 0; render();
  } catch {
    const saved = localAdditions();
    saved.push(rec);
    try { localStorage.setItem(LS_KEY, JSON.stringify(saved)); } catch {}
    DATA.push({
      id: DATA.length + 1, uid: "local-" + saved.length,
      text_x: rec.text_x, text_y: rec.text_y, pinyin: "", audio: null,
      hsk_level: null, target_word: "", genre: rec.genre, source: rec.source,
      year: null, license: "Foydalanuvchi qo‘shgan (brauzerda)", checked: false,
      local_pending: true,
    });
    setMsg("Server API topilmadi — yozuv faqat shu brauzerda (localStorage) qoldi va admin uni ko‘rmaydi. "
      + "Admin paneliga tushishi uchun lokal server (scripts/server.py) orqali yuboring.", "err");
    $("addForm").reset();
    page = 0; render(); renderStats();
  }
  btn.disabled = false;
}

/* ---------- downloads (TSV / TMX) ---------- */
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function tsvCell(s) { return String(s ?? "").replace(/[\t\r\n]+/g, " "); }

$("dlTsv").addEventListener("click", () => {
  const lines = ["id\ttext_x\ttext_y\tgenre\tsource\tlicense\tchecked\tpinyin\thsk_level\ttarget_word\taudio"];
  for (const r of DATA) lines.push([r.id, r.text_x, r.text_y, r.genre, r.source, r.license,
    r.checked ? "ha" : "yo‘q", r.pinyin, r.hsk_level ?? "", r.target_word, r.audio ?? ""].map(tsvCell).join("\t"));
  download("corpus.tsv", lines.join("\n"), "text/tab-separated-values;charset=utf-8");
});

$("dlTmx").addEventListener("click", () => {
  const x = s => esc(s).replace(/"/g, "&quot;");
  const tus = DATA.map(r =>
    `<tu><tuv xml:lang="zh-CN"><seg>${x(r.text_x)}</seg></tuv><tuv xml:lang="uz"><seg>${x(r.text_y)}</seg></tuv></tu>`).join("");
  download("corpus.tmx",
    `<?xml version="1.0" encoding="UTF-8"?>\n<tmx version="1.4"><header creationtool="uz-zh-corpus" segtype="sentence" adminlang="uz" srclang="zh-CN" o-tmf="x" datatype="x" /><body>${tus}</body></tmx>`,
    "text/xml;charset=utf-8");
});

/* ---------- wiring ---------- */
function showView(name) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("active", b.dataset.view === name));
  document.querySelectorAll(".view").forEach(v => v.hidden = v.id !== "view-" + name);
  if (name === "stats") renderStats();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll(".tabs button").forEach(btn =>
  btn.addEventListener("click", () => showView(btn.dataset.view)));
document.querySelectorAll("[data-goto]").forEach(el => el.addEventListener("click", () => {
  showView(el.dataset.goto);
  if (el.dataset.goto === "search") setTimeout(() => els.q.focus(), 50);
}));

/* Auth modal: accounts are a later stage; the corpus is open for now. */
const authModal = $("authModal");
if (authModal) {
  const openAuth = mode => {
    $("authTitle").textContent = mode === "register" ? "Ro‘yxatdan o‘tish" : "Kirish";
    authModal.hidden = false;
    $("authClose").focus();
  };
  document.querySelectorAll(".auth-open").forEach(b =>
    b.addEventListener("click", () => openAuth(b.dataset.mode)));
  $("authClose").addEventListener("click", () => authModal.hidden = true);
  authModal.addEventListener("click", e => { if (e.target === authModal) authModal.hidden = true; });
  document.addEventListener("keydown", e => { if (e.key === "Escape") authModal.hidden = true; });
}

/* Example card -> search that word in the corpus. */
const exampleCard = $("exampleCard");
if (exampleCard) exampleCard.addEventListener("click", () => {
  els.q.value = "学生";
  els.whole.checked = false;
  page = 0; render();
  document.querySelector(".controls").scrollIntoView({ behavior: "smooth" });
});
for (const el of [els.q, els.level, els.genre, els.direction]) {
  el.addEventListener("input", () => { page = 0; render(); });
  el.addEventListener("change", () => { page = 0; render(); });
}
els.whole.addEventListener("change", () => { page = 0; render(); });
els.showPinyin.addEventListener("change", render);
els.prev.addEventListener("click", () => { page--; render(); window.scrollTo({ top: 0 }); });
els.next.addEventListener("click", () => { page++; render(); window.scrollTo({ top: 0 }); });
$("addForm").addEventListener("submit", submitPair);

/* ---------- load ---------- */
fetch("data.json")
  .then(r => r.json())
  .then(data => {
    DATA = data;
    for (const rec of localAdditions()) {
      DATA.push({
        id: DATA.length + 1, uid: "local", text_x: rec.text_x, text_y: rec.text_y,
        pinyin: "", audio: null, hsk_level: null, target_word: "", genre: rec.genre,
        source: rec.source, year: null, license: "Foydalanuvchi qo‘shgan (brauzerda)", checked: false,
        local_pending: true,
      });
    }
    DATA.forEach((r, i) => r.id = i + 1);
    const genres = [...new Set(DATA.map(r => r.genre).filter(Boolean))].sort();
    for (const g of genres) {
      const o = document.createElement("option"); o.value = g; o.textContent = g;
      els.genre.appendChild(o);
    }
    render();
  })
  .catch(() => { els.stats.textContent = "data.json topilmadi — avval: python scripts/build_site.py"; });
