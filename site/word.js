"use strict";
/* Word page: ?w=<word>. Data: word_index.json (built by scripts/build_word_pages.py).
 * Sections: header (pinyin with tones, HSK level, part of speech, English gloss),
 * morphological breakdown (components), example sentences with audio, and
 * a tone practice panel built from the example sentences' pinyin. */

const $ = (id) => document.getElementById(id);
const esc = (s) => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };

const TONE_MARKS = {
  "ā": [1, "a"], "á": [2, "a"], "ǎ": [3, "a"], "à": [4, "a"],
  "ē": [1, "e"], "é": [2, "e"], "ě": [3, "e"], "è": [4, "e"],
  "ī": [1, "i"], "í": [2, "i"], "ǐ": [3, "i"], "ì": [4, "i"],
  "ō": [1, "o"], "ó": [2, "o"], "ǒ": [3, "o"], "ò": [4, "o"],
  "ū": [1, "u"], "ú": [2, "u"], "ǔ": [3, "u"], "ù": [4, "u"],
  "ǖ": [1, "ü"], "ǘ": [2, "ü"], "ǚ": [3, "ü"], "ǜ": [4, "ü"],
};

/* Tone number of one pinyin syllable from its diacritic (5 = neutral). */
function toneOf(syllable) {
  for (const ch of syllable.normalize("NFC")) {
    if (TONE_MARKS[ch]) return TONE_MARKS[ch][0];
  }
  return 5;
}

/* Split a pinyin string into syllables. Example pinyin is space-separated. */
function syllables(py) {
  return (py || "").trim().split(/\s+/).filter(Boolean);
}

function pinyinHtml(py) {
  return syllables(py).map(s => `<span class="tone-${toneOf(s)}">${esc(s)}</span>`).join(" ");
}

/* Audio path from data (audio/<file>.mp3) to a playable URL: CDN first, GitHub raw second. */
function audioUrls(path) {
  if (!path) return [];
  const rel = path.replace(/^\/+/, "");
  const urls = [];
  if (window.SUPABASE_URL && rel.startsWith("audio/")) {
    const base = String(window.SUPABASE_URL).replace(/\/+$/, "");
    urls.push(`${base}/storage/v1/object/public/audio/${encodeURIComponent(rel.slice(6))}`);
  }
  urls.push(`https://raw.githubusercontent.com/abdumahkamoripov5-ui/ozbek-xitoy-korpusi/main/${rel}`);
  return urls;
}

let currentAudio = null;
function playUrls(urls, rate = 1) {
  if (currentAudio) currentAudio.pause();
  let i = 0;
  const audio = new Audio();
  currentAudio = audio;
  const next = () => {
    if (i >= urls.length) return;
    audio.src = urls[i++];
    audio.playbackRate = rate;
    audio.play().catch(next);
  };
  audio.addEventListener("error", next);
  next();
}

function componentsHtml(comps) {
  if (!comps || !comps.length) return `<p class="word-note">Tahlil uchun ma’lumot yo‘q.</p>`;
  const pills = comps.map(c => `
    <span class="pill${c.known ? "" : " unknown"}">${esc(c.t)}
      <small>${c.p ? esc(c.p) : "—"}${c.g ? " · " + esc(c.g) : ""}${c.known ? "" : " · noma’lum"}</small>
    </span>`).join("");
  const parts = comps.length > 1 ? comps.map(c => c.t).join(" + ") : "";
  return `${pills}${parts ? `<p class="word-note">Tarkib: ${esc(parts)}</p>` : `<p class="word-note">Bir bo‘lak: lug‘atda bo‘linmaydi.</p>`}`;
}

/* Uzbek-speaker pronunciation hints, per pinyin initial (only shown for initials that occur). */
const INITIAL_HINTS = {
  zh: "Tilning uchini orqaga qaytarib, qattiq tanglayga tegizing. O‘zbekcha “j” ga o‘xshamaydi.",
  ch: "zh ning nafasli varianti: tilning uchi orqada, kuchli nafas bilan.",
  sh: "Tilning uchi orqada, “sh” kabi, lekin qaytarilgan holda.",
  r:  "Tilning uchi orqada, ingliz “r” kabi. “j” yoki “z” emas.",
  z:  "Tilning uchi tishlar orqasida, “ts” ga yaqin tovush.",
  c:  "z ning nafasli varianti: kuchli nafas bilan “ts”.",
  s:  "Tilning uchi tishlar orqasida, o‘zbekcha “s” kabi.",
  j:  "Tilning o‘rtasi qattiq tanglayga tegadi, yumshoq “dj”. O‘zbekcha “j” emas.",
  q:  "j ning nafasli varianti: tilning o‘rtasi bilan, kuchli nafas bilan.",
  x:  "Tilning o‘rtasi qattiq tanglayga yaqin, yumshoq “sh” ga o‘xshash.",
};
const UMLAUT_HINT = "“ü” o‘zbek tilida yo‘q: lablarni “u” deyishdagidek yumaloq qilib, “i” deb ayting. j, q, x dan keyin “u” yozilsa ham shu tovush.";
const TONE_HINTS = "Ohang: 1 — tekis baland, 2 — ko‘tarilish, 3 — avval pasayib keyin ko‘tarilish, 4 — keskin tushish, 5 — yengil, qisqa.";

/* Initial and final of a pinyin syllable, ignoring tone marks. */
function splitSyllable(syl) {
  const plain = syl.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const m = plain.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxzcsrwy])?(.*)$/);
  return { initial: m[1] || "", final: m[2] || "", umlaut: /ü|v/.test(syl.normalize("NFC").toLowerCase()) };
}

function pronunciationHtml(entries) {
  const syls = entries.flatMap(py => syllables(py));
  if (!syls.length) return `<p class="word-note">Talaffuz eslatmasi uchun ma’lumot yo‘q.</p>`;
  const found = new Set();
  let umlaut = false;
  for (const s of syls) {
    const { initial, final, umlaut: u } = splitSyllable(s);
    if (INITIAL_HINTS[initial]) found.add(initial);
    if (u || (/^[jqx]$/.test(initial) && final.startsWith("u"))) umlaut = true;
  }
  const items = [...found].map(i => `<li><strong>${esc(i)}-</strong> ${esc(INITIAL_HINTS[i])}</li>`);
  if (umlaut) items.push(`<li><strong>ü</strong> ${esc(UMLAUT_HINT)}</li>`);
  items.push(`<li><strong>Ohang</strong> ${esc(TONE_HINTS)}</li>`);
  return `<ul class="pron-list">${items.join("")}</ul>`;
}

/* Stroke order (HanziWriter). The library and per-character stroke data come from jsDelivr,
 * loaded only when a learner asks for them. */
const HW_SRC = "https://cdn.jsdelivr.net/npm/hanzi-writer@3.5.0/dist/hanzi-writer.min.js";
const HW_DATA = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/";
let hwLoading = null;
function loadHanziWriter() {
  if (window.HanziWriter) return Promise.resolve(window.HanziWriter);
  if (!hwLoading) {
    hwLoading = new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = HW_SRC; s.async = true;
      s.onload = () => ok(window.HanziWriter);
      s.onerror = () => { hwLoading = null; fail(new Error("HanziWriter yuklanmadi")); };
      document.head.appendChild(s);
    });
  }
  return hwLoading;
}
/* Writing area size follows the box (larger on desktop, fits a phone screen). */
function strokeSize(box) {
  const w = box?.getBoundingClientRect().width || 0;
  return Math.max(200, Math.min(460, Math.round(w) || 360));
}
const strokeWriters = new Map();
function strokeHtml(word) {
  const chars = [...word].filter(c => /[\u4e00-\u9fff]/.test(c));
  if (!chars.length) return `<p class="word-note">Bu so‘zda iyeroglif yo‘q.</p>`;
  return `<div class="stroke-grid">${chars.map((c, i) => `
    <div class="stroke-cell">
      <div class="stroke-box" id="stroke-${i}" aria-label="${esc(c)} yozish tartibi"></div>
      <div class="stroke-side">
        <p class="stroke-hint">Mashq rejimida belgini chap tomondagi maydonga o‘zingiz chizing: har bir to‘g‘ri zarba hisoblanadi.</p>
        <div class="stroke-progress" aria-hidden="true"><span id="stroke-bar-${i}"></span></div>
        <div class="stroke-meter">
          <span class="stroke-count" id="stroke-count-${i}">0 / ?</span>
          <span class="stroke-mistakes" id="stroke-mistakes-${i}"></span>
        </div>
        <div class="word-actions">
          <button type="button" class="btn-ghost small" data-stroke="play" data-i="${i}" data-char="${esc(c)}">▶ Tartib</button>
          <button type="button" class="btn-ghost small" data-stroke="quiz" data-i="${i}" data-char="${esc(c)}">✍ Mashq</button>
          <button type="button" class="btn-ghost small" data-stroke="hint" data-i="${i}" data-char="${esc(c)}">💡 Maslahat</button>
          <button type="button" class="btn-ghost small" data-stroke="reset" data-i="${i}" data-char="${esc(c)}">↻ Qayta</button>
        </div>
        <p class="word-note stroke-status" id="stroke-status-${i}" role="status"></p>
      </div>
    </div>`).join("")}</div>`;
}
/* Quiz with live feedback: a progress bar, correct strokes out of the total, mistakes, and a hint. */
function setStrokeUi(i, done, total, mistakes) {
  const bar = document.getElementById(`stroke-bar-${i}`);
  const count = document.getElementById(`stroke-count-${i}`);
  const miss = document.getElementById(`stroke-mistakes-${i}`);
  if (bar) bar.style.width = total ? `${Math.round(100 * done / total)}%` : "0%";
  if (count) count.textContent = `${done} / ${total || "?"}`;
  if (miss) { miss.textContent = mistakes ? `Xatolar: ${mistakes}` : ""; miss.className = "stroke-mistakes" + (mistakes ? " bad" : ""); }
}
function startStrokeQuiz(writer, status, i) {
  const say = (t, cls = "") => { if (status) { status.textContent = t; status.className = "word-note stroke-status " + cls; } };
  let done = 0, total = 0, mistakes = 0;
  writer.cancelQuiz?.();
  setStrokeUi(i, 0, 0, 0);
  say("Yozing: birinchi zarbani chizing");
  writer.quiz({
    showHintAfterMisses: 2,
    onMistake: d => { mistakes = d.totalMistakes; setStrokeUi(i, done, total, mistakes); say(`Xato. Bu zarba bo‘yicha qayta urining`, "err"); },
    onCorrectStroke: d => {
      done += 1; total = done + d.strokesRemaining; setStrokeUi(i, done, total, mistakes);
      say(d.strokesRemaining > 0 ? `To‘g‘ri! Qolgan zarbalar: ${d.strokesRemaining}` : "To‘g‘ri! Oxirgi zarba.", "ok");
    },
    onComplete: d => { mistakes = d.totalMistakes; setStrokeUi(i, total || done, total || done, mistakes); say(`✓ Tugallandi. Xatolar: ${d.totalMistakes}. "↻ Qayta" bilan yana mashq qiling.`, "ok"); },
  });
}
async function strokeAction(btn) {
  const i = btn.dataset.i, ch = btn.dataset.char, mode = btn.dataset.stroke;
  const status = document.getElementById(`stroke-status-${i}`);
  const box = document.getElementById(`stroke-${i}`);
  try {
    if (status) status.textContent = "Yuklanmoqda…";
    const HW = await loadHanziWriter();
    let entry = strokeWriters.get(i);
    if (!entry || entry.ch !== ch) {
      box.innerHTML = "";
      const created = HW.create(box, ch, {
        width: strokeSize(box), height: strokeSize(box), padding: 10, showOutline: true, strokeAnimationSpeed: 1, delayBetweenStrokes: 250,
        charDataLoader: (c, onLoad, onError) => fetch(HW_DATA + encodeURIComponent(c) + ".json")
          .then(r => { if (!r.ok) throw new Error("data"); return r.json(); })
          .then(onLoad).catch(onError),
      });
      entry = { ch, writer: created };
      strokeWriters.set(i, entry);
    }
    const writer = entry.writer;
    if (status) status.textContent = "";
    if (mode === "quiz" || mode === "reset") startStrokeQuiz(writer, status, i);
    else if (mode === "hint") {
      // Show the correct stroke order once, then start the quiz again from the first stroke.
      writer.cancelQuiz?.(); writer.animateCharacter();
      if (status) status.textContent = "Tartibni ko‘ring, so‘ng mashq qayta boshlanadi…";
      setTimeout(() => startStrokeQuiz(writer, status, i), 2600);
    }
    else { writer.cancelQuiz?.(); writer.animateCharacter(); }
  } catch (e) {
    if (status) status.textContent = "Yozish tartibi hozir yuklanmadi.";
  }
}

/* Favourite words, kept in this browser (localStorage). */
const FAV_KEY = "corpus_word_fav";
function favList() {
  try { return JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); } catch { return []; }
}
function setFavList(list) {
  try { localStorage.setItem(FAV_KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}

function examplesHtml(list) {
  if (!list.length) return `<p class="word-note">Bu so‘z bilan misol gap topilmadi.</p>`;
  return list.map((ex, idx) => `
    <div class="ex">
      <div class="zh">${esc(ex.zh)}
        ${ex.status !== "approved" ? `<span class="badge-draft">AI tarjima, tekshirilmagan</span>` : ""}
      </div>
      <div class="py">${pinyinHtml(ex.pinyin)}</div>
      <div class="uz">${esc(ex.uz)}</div>
      <div class="word-actions">
        <button type="button" class="btn-ghost small" data-ex="${idx}" data-rate="1">▶ Tinglash</button>
        <button type="button" class="btn-ghost small" data-ex="${idx}" data-rate="0.75">🐢 Sekin</button>
      </div>
    </div>`).join("");
}

/* Tone practice: each syllable of the first example, with a play button per tone. */
function tonePracticeHtml(list) {
  const ex = list.find(e => e.audio) || list[0];
  if (!ex) return `<p class="word-note">Mashq uchun gap yo‘q.</p>`;
  const sy = syllables(ex.pinyin);
  return `
    <p class="word-note">Quyidagi gapni tinglang, so‘ng har bo‘g‘inning tonini tekshiring (1 — tekis, 2 — ko‘tarilish, 3 — pastga-yuqoriga, 4 — tushish, 5 — yengil).</p>
    <div class="zh">${esc(ex.zh)}</div>
    <div class="py">${sy.map(s => `<span class="pill"><span class="tone-${toneOf(s)}">${esc(s)}</span><small>ton ${toneOf(s)}</small></span>`).join("")}</div>
    <div class="word-actions"><button type="button" class="btn-ghost small" data-tone="practice" data-ex="${list.indexOf(ex)}" data-rate="0.75">🐢 Sekin tinglash</button></div>`;
}

function render(word, entry) {
  const view = $("wordView");
  const level = entry.level ? `HSK ${entry.level}` : "HSK";
  const lesson = entry.lesson ? `<a class="tag" href="index.html?q=&lesson=${encodeURIComponent(`${entry.level}-${entry.lesson}`)}">${entry.lesson}-dars</a>` : "";
  view.innerHTML = `
    <div class="word-hero">
      <div class="word-zh">${esc(word)}</div>
      <div>
        <p class="word-title">Morfologik tahlil va misollar</p>
        ${entry.pinyin ? `<div class="word-pinyin py">${pinyinHtml(entry.pinyin)}</div>` : `<p class="word-note">Bu belgining lug‘at talaffuzi yo‘q, quyida misol gaplar bor.</p>`}
        <div class="word-meta">
          <span class="tag">${esc(level)}</span>
          ${entry.pos ? `<span class="tag">${esc(entry.pos)}</span>` : ""}
          ${lesson || ""}
        </div>
        ${entry.gloss_en ? `<p class="word-gloss">${esc(entry.gloss_en)}</p>` : ""}
        <div class="word-tools">
          <button type="button" class="btn-ghost small" id="printBtn">🖨 Chop etish</button>
          <button type="button" class="btn-ghost small" id="favBtn" aria-pressed="false">☆ Saqlash</button>
        </div>
      </div>
    </div>

    <section class="word-card">
      <h2>Morfologik tahlil</h2>
      <p class="word-note">Avtomatik tahlil: so‘z lug‘atdagi eng uzun mos bo‘laklarga bo‘linadi.</p>
      ${componentsHtml(entry.components)}
    </section>

    <section class="word-card">
      <h2>Yozish tartibi</h2>
      <p class="word-note">Har bir iyeroglifning zarbalar tartibi. "▶ Tartib" animatsiyani ko‘rsatadi, "✍ Mashq" esa o‘zingiz yozib ko‘rishga imkon beradi.</p>
      ${strokeHtml(word)}
    </section>

    <section class="word-card">
      <h2>Talaffuz eslatmasi (o‘zbek tilida)</h2>
      ${pronunciationHtml([entry.pinyin || "", ...entry.examples.map(e => e.pinyin || "")])}
    </section>

    ${entry.compounds ? `
    <section class="word-card">
      <h2>Bu belgi ishtirokidagi so‘zlar (${entry.compounds.length})</h2>
      <p class="word-note">Ushbu belgi qatnashgan HSK so‘zlari. Bosing, shu so‘zning sahifasi ochiladi.</p>
      ${entry.compounds.map(c => `<a class="pill" href="word.html?w=${encodeURIComponent(c)}">${esc(c)}</a>`).join("")}
    </section>` : ""}

    <section class="word-card">
      <h2>Misol gaplar (${entry.examples.length})</h2>
      ${examplesHtml(entry.examples)}
    </section>

    <section class="word-card">
      <h2>Ton mashqi</h2>
      ${tonePracticeHtml(entry.examples)}
    </section>`;

  const exs = entry.examples;
  view.querySelectorAll("button[data-ex], button[data-tone]").forEach(btn => {
    btn.addEventListener("click", () => {
      const ex = exs[Number(btn.dataset.ex)];
      if (ex) playUrls(audioUrls(ex.audio), Number(btn.dataset.rate));
    });
  });
  $("printBtn").addEventListener("click", () => window.print());
  view.querySelectorAll("button[data-stroke]").forEach(btn => btn.addEventListener("click", () => strokeAction(btn)));

  const favBtn = $("favBtn");
  const paintFav = () => {
    const on = favList().includes(word);
    favBtn.textContent = on ? "★ Saqlangan" : "☆ Saqlash";
    favBtn.setAttribute("aria-pressed", String(on));
  };
  favBtn.addEventListener("click", () => {
    const list = favList();
    const i = list.indexOf(word);
    if (i >= 0) list.splice(i, 1); else list.push(word);
    setFavList(list);
    paintFav();
  });
  paintFav();
}

async function loadIndex() {
  const resp = await fetch("word_index.json");
  if (!resp.ok) throw new Error("word_index.json yuklanmadi");
  return resp.json();
}

async function main() {
  const q = new URLSearchParams(window.location.search).get("w") || "";
  let index;
  try { index = await loadIndex(); } catch (e) {
    $("wordView").innerHTML = `<p>Ma’lumot yuklanmadi.</p>`;
    return;
  }
  const words = index.words || {};
  const list = $("wordList");
  list.innerHTML = Object.keys(words).map(w => `<option value="${esc(w)}"></option>`).join("");

  let chars = null;
  const loadChars = async () => {
    if (!chars) {
      try { chars = (await (await fetch("char_index.json")).json()).chars || {}; } catch { chars = {}; }
    }
    return chars;
  };

  const go = async (w) => {
    let entry = words[w];
    if ([...w].length === 1) {
      const ch = (await loadChars())[w];
      if (ch) entry = { ...(entry || {}), ...ch, ...(entry ? { components: entry.components, examples: entry.examples.length ? entry.examples : ch.examples } : {}) };
    }
    if (!entry) {
      $("wordView").innerHTML = `<p>“${esc(w)}” bo‘yicha ma’lumot topilmadi.</p>`;
      return;
    }
    history.replaceState(null, "", `word.html?w=${encodeURIComponent(w)}`);
    document.title = `${w} · So‘z · O‘zbek-xitoy o‘quv parallel korpusi`;
    render(w, entry);
  };

  $("wordSearch").addEventListener("submit", (e) => {
    e.preventDefault();
    go($("wordInput").value.trim());
  });

  if (q) {
    $("wordInput").value = q;
    go(q);
  } else {
    $("wordView").innerHTML = `<p>So‘zni yuqoridan tanlang yoki kiriting.</p>`;
  }
}

main();
