"use strict";
/* Worksheet: per HSK level and lesson. Three modes:
 *  - table: word, pinyin, English gloss, example sentence, Uzbek translation
 *    (pinyin/gloss and translation each hide as an answer key; click a cell to reveal it)
 *  - blank: the target word is blanked in the example sentence; the learner types the pinyin
 *  - cards: printable cut-out cards (front: hanzi; back: pinyin, gloss, example translation)
 */

const esc = (s) => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };

/* Pinyin comparison: ignore tone marks, digits, spaces and case, so "ni hao" and "nǐ hǎo" match. */
const pinyinKey = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-zü]/g, "");

async function main() {
  const [lessons, index] = await Promise.all([
    fetch("hsk_lessons.json").then(r => r.json()),
    fetch("word_index.json").then(r => r.json()),
  ]);
  const words = index.words || {};
  const levelSel = document.getElementById("level");
  const sel = document.getElementById("lesson");
  const modeSel = document.getElementById("mode");
  const showUz = document.getElementById("showUz");
  const showPy = document.getElementById("showPy");
  const table = document.getElementById("sheet");
  const tbody = table.querySelector("tbody");
  const thead = table.querySelector("thead");
  const cardsWrap = document.getElementById("cardsWrap");
  const tableWrap = document.getElementById("tableWrap");
  const info = document.getElementById("info");

  levelSel.innerHTML = `<option value="all">Barcha darajalar</option>` +
    ["1", "2", "3"].map(l => `<option value="${l}">HSK ${l}</option>`).join("");

  function fillLessons() {
    const level = levelSel.value;
    const list = lessons.filter(l => level === "all" || String(l.book) === level);
    sel.innerHTML = list.map(l => `<option value="${esc(l.id)}">HSK ${l.book}, ${l.lesson ? l.lesson + "-dars: " + esc(l.title) : "qo‘shimcha"}</option>`).join("");
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get("level") && ["1", "2", "3"].includes(params.get("level"))) levelSel.value = params.get("level");
  fillLessons();
  if (params.get("lesson") && lessons.some(l => l.id === params.get("lesson"))) {
    const lesson = lessons.find(l => l.id === params.get("lesson"));
    levelSel.value = String(lesson.book);
    fillLessons();
    sel.value = lesson.id;
  }

  function currentWords() {
    const lesson = lessons.find(l => l.id === sel.value);
    if (!lesson) return [];
    return lesson.words.map((w, i) => ({ w, i, e: words[w] })).filter(x => x.e);
  }

  /* Blank a target word out of its example sentence; null if the word is not in the sentence. */
  function blankSentence(zh, word) {
    const at = zh.indexOf(word);
    if (at < 0) return null;
    return zh.slice(0, at) + "＿＿" + zh.slice(at + word.length);
  }

  function renderTable() {
    const rows = currentWords();
    thead.innerHTML = `<tr><th>№</th><th>So‘z</th><th>Pinyin</th><th>Ma’nosi (EN)</th><th>Misol gap</th><th>Tarjima</th></tr>`;
    tbody.innerHTML = rows.map(({ w, i, e }) => {
      const ex = e.examples[0];
      return `<tr style="--i:${i}">
        <td>${i + 1}</td>
        <td class="zh">${esc(w)}</td>
        <td class="reveal-py" data-reveal>${esc(e.pinyin || "—")}</td>
        <td class="reveal-py" data-reveal>${esc(e.gloss_en || "—")}</td>
        <td class="zh">${ex ? esc(ex.zh) : "—"}</td>
        <td class="uz" data-reveal>${ex ? esc(ex.uz) : "—"}</td>
      </tr>`;
    }).join("");
    info.textContent = `${rows.length} ta so‘z. Pinyin va tarjima ustunlari javob kaliti sifatida yashirilishi mumkin — ustun ustiga bosib ko‘rishingiz mumkin.`;
    table.classList.toggle("hide-uz", !showUz.checked);
    table.classList.toggle("hide-py", !showPy.checked);
  }

  function renderBlank() {
    const rows = currentWords();
    thead.innerHTML = `<tr><th>№</th><th>Gap (bo‘sh joy)</th><th>Pinyin yozing</th><th>Natija</th></tr>`;
    let n = 0;
    tbody.innerHTML = rows.map(({ w, i, e }) => {
      const ex = e.examples.find(x => x.zh && x.zh.includes(w));
      if (!ex || !e.pinyin) return "";
      n++;
      return `<tr style="--i:${i}" data-word="${esc(w)}" data-py="${esc(e.pinyin)}">
        <td>${i + 1}</td>
        <td class="zh">${esc(blankSentence(ex.zh, w))}<div class="blank-uz">${esc(ex.uz)}</div></td>
        <td><input class="blank-input" type="text" placeholder="pinyin…" aria-label="Pinyin"></td>
        <td><button type="button" class="btn-ghost small" data-check>Tekshirish</button> <button type="button" class="btn-ghost small" data-show>Ko‘rsatish</button>
          <span class="blank-result" aria-live="polite"></span></td>
      </tr>`;
    }).join("");
    info.textContent = `${n} ta gap. Ohang belgilarini yozish shart emas: "ni hao" va "nǐ hǎo" bir xil qabul qilinadi.`;
  }

  function renderCards() {
    const rows = currentWords();
    cardsWrap.innerHTML = rows.map(({ w, e }) => {
      const ex = e.examples[0];
      return `<div class="card-pair">
        <div class="card front"><div class="card-zh">${esc(w)}</div></div>
        <div class="card back">
          <div class="card-py">${esc(e.pinyin || "")}</div>
          <div class="card-gloss">${esc(e.gloss_en || "")}</div>
          <div class="card-uz">${ex ? esc(ex.uz) : ""}</div>
        </div>
      </div>`;
    }).join("");
    info.textContent = `${rows.length} ta kartochka. Old tomoni — iyeroglif, orqa tomoni — pinyin, ma’no va misol tarjimasi. Chop etib, kesib oling.`;
  }

  function render() {
    const mode = modeSel.value;
    tableWrap.hidden = mode === "cards";
    cardsWrap.hidden = mode !== "cards";
    document.querySelectorAll(".table-only").forEach(el => { el.hidden = mode !== "table"; });
    if (mode === "table") renderTable();
    else if (mode === "blank") renderBlank();
    else renderCards();
  }

  levelSel.addEventListener("change", () => { fillLessons(); render(); });
  sel.addEventListener("change", render);
  modeSel.addEventListener("change", render);
  showUz.addEventListener("change", render);
  showPy.addEventListener("change", render);
  document.getElementById("printBtn").addEventListener("click", () => window.print());

  /* Click a hidden cell to reveal it (answer key). */
  tbody.addEventListener("click", e => {
    const cell = e.target.closest("[data-reveal]");
    if (cell) { cell.classList.toggle("revealed"); return; }
    const row = e.target.closest("tr[data-word]");
    if (!row) return;
    const input = row.querySelector(".blank-input");
    const result = row.querySelector(".blank-result");
    if (e.target.matches("[data-check]")) {
      const ok = pinyinKey(input.value) === pinyinKey(row.dataset.py);
      result.textContent = ok ? "✓ To‘g‘ri" : "✗ Qayta urining";
      result.className = "blank-result " + (ok ? "ok" : "err");
    }
    if (e.target.matches("[data-show]")) {
      input.value = row.dataset.py;
      result.textContent = "Javob: " + row.dataset.py;
      result.className = "blank-result";
    }
  });
  tbody.addEventListener("keydown", e => {
    if (e.key !== "Enter" || !e.target.matches(".blank-input")) return;
    e.target.closest("tr").querySelector("[data-check]").click();
  });

  render();
}

main().catch(() => {
  document.getElementById("info").textContent = "Ma’lumot yuklanmadi.";
});
