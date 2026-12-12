"use strict";
const $ = id => document.getElementById(id);
const listEl = $("adminList"), msgEl = $("adminMsg"), tokenInput = $("tokenInput");

function esc(s) { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; }
function escAttr(s) { return esc(s).replace(/"/g, "&quot;"); }
/* Pending rows have no mp3 yet — listen via browser TTS (zh-CN voice). */
let speakingBtn = null;
function speakZh(btn, text) {
  if (!text || !("speechSynthesis" in window)) return;
  if (speakingBtn === btn && window.speechSynthesis.speaking) {
    window.speechSynthesis.cancel();
    btn.textContent = "▶ Tinglash";
    speakingBtn = null;
    return;
  }
  window.speechSynthesis.cancel();
  if (speakingBtn) speakingBtn.textContent = "▶ Tinglash";
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "zh-CN";
  const voice = window.speechSynthesis.getVoices().find(v => /^zh[-_]/i.test(v.lang));
  if (voice) u.voice = voice;
  u.rate = 0.92;
  speakingBtn = btn;
  btn.textContent = "⏸ To‘xtatish";
  u.onend = u.onerror = () => { if (speakingBtn === btn) { btn.textContent = "▶ Tinglash"; speakingBtn = null; } };
  window.speechSynthesis.speak(u);
}
function setMsg(text, cls) { msgEl.textContent = text || ""; msgEl.className = "form-msg " + (cls || ""); }
function token() { return sessionStorage.getItem("corpus_admin_token") || ""; }

async function api(path, opts = {}) {
  return fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", "X-Admin-Token": token(), ...(opts.headers || {}) },
  });
}

async function load() {
  if (!token()) { listEl.innerHTML = ""; return; }
  setMsg("Yuklanmoqda…");
  let data;
  try {
    const r = await api("/api/admin/pending");
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Xato");
  } catch (e) {
    setMsg("Kirish imkoni yo‘q: " + e.message + " (scripts/server.py ishlayaptimi, token to‘g‘rimi?)", "err");
    listEl.innerHTML = "";
    return;
  }
  setMsg("");
  const items = data.pending || [];
  if (!items.length) {
    listEl.innerHTML = '<div class="empty">Kutilayotgan hissalar yo‘q. Yangi yuborilgan juftlik shu yerga tushadi.</div>';
    return;
  }
  listEl.innerHTML = items.map(r => `
    <article class="pair pending-card">
      <div class="cols">
        <div class="col zh-col"><div class="lang zh">Xitoycha (X)</div>
          <div class="maintext">${esc(r.zh_hans)}</div>
          ${r.pinyin ? `<div class="pinyin">${esc(r.pinyin)}</div>` : ""}
        </div>
        <div class="col uz-col"><div class="lang uz">O‘zbekcha (Y)</div>
          <div class="maintext">${esc(r.uz)}</div>
        </div>
      </div>
      <div class="meta">
        <span class="tag">Manba: ${esc(r.source_text)}</span>
        <span class="tag">${esc(r.domain)}</span>
        <span class="tag">${esc((r.submitted_at || "").replace("T", " ").slice(0, 19))} (UTC)</span>
        <button type="button" class="play" data-zh="${escAttr(r.zh_hans || "")}" aria-label="Xitoycha gapni tinglash">▶ Tinglash</button>
        <span class="admin-actions">
          <button type="button" class="approve" data-id="${escAttr(r.pending_id)}">✓ Tasdiqlash — korpusga qo‘shish</button>
          <button type="button" class="reject" data-id="${escAttr(r.pending_id)}">Rad etish</button>
        </span>
      </div>
    </article>`).join("");

  listEl.querySelectorAll(".approve").forEach(b => b.addEventListener("click", () => act(b.dataset.id, "approve")));
  listEl.querySelectorAll(".reject").forEach(b => b.addEventListener("click", () => act(b.dataset.id, "reject")));
}

async function act(id, action) {
  let reject_reason = "";
  if (action === "reject") {
    reject_reason = (prompt("Rad etish sababi (majburiy):") || "").trim();
    if (!reject_reason) { setMsg("Rad etish sababi kiritilmadi — amal bekor qilindi.", "err"); return; }
  }
  setMsg("Bajarilmoqda…");
  try {
    const r = await api("/api/admin/" + action, { method: "POST", body: JSON.stringify({ pending_id: id, reject_reason }) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Xato");
    setMsg(action === "approve" ? "Tasdiqlandi — yozuv korpusga qo‘shildi." : "Rad etildi.", "ok");
  } catch (e) {
    setMsg("Xato: " + e.message, "err");
  }
  load();
}

listEl.addEventListener("click", e => {
  const btn = e.target.closest?.(".play");
  if (btn) speakZh(btn, btn.dataset.zh || "");
});

$("tokenForm").addEventListener("submit", e => {
  e.preventDefault();
  sessionStorage.setItem("corpus_admin_token", tokenInput.value.trim());
  load();
});

if (token()) { tokenInput.value = token(); load(); }
