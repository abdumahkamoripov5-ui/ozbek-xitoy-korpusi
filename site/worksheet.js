"use strict";
/* Printable worksheet per HSK lesson: word, pinyin, English gloss, one example
 * sentence, and its Uzbek translation (can be hidden as an answer key). */

const esc = (s) => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };

async function main() {
  const [lessons, index] = await Promise.all([
    fetch("hsk_lessons.json").then(r => r.json()),
    fetch("word_index.json").then(r => r.json()),
  ]);
  const words = index.words || {};
  const sel = document.getElementById("lesson");
  sel.innerHTML = lessons.map(l => `<option value="${esc(l.id)}">HSK ${l.book}, ${l.lesson ? l.lesson + "-dars: " + esc(l.title) : "qo‘shimcha"}</option>`).join("");

  const params = new URLSearchParams(window.location.search);
  if (params.get("lesson") && lessons.some(l => l.id === params.get("lesson"))) sel.value = params.get("lesson");

  const tbody = document.querySelector("#sheet tbody");
  const table = document.getElementById("sheet");
  const showUz = document.getElementById("showUz");

  function render() {
    const lesson = lessons.find(l => l.id === sel.value);
    if (!lesson) return;
    let n = 0;
    tbody.innerHTML = lesson.words.map((w, i) => {
      const e = words[w];
      if (!e) return "";
      n++;
      const ex = e.examples[0];
      return `<tr style="--i:${i}">
        <td>${i + 1}</td>
        <td class="zh">${esc(w)}</td>
        <td>${esc(e.pinyin)}</td>
        <td>${esc(e.gloss_en)}</td>
        <td class="zh">${ex ? esc(ex.zh) : "—"}</td>
        <td class="uz">${ex ? esc(ex.uz) : "—"}</td>
      </tr>`;
    }).join("");
    document.getElementById("info").textContent = `${n} ta so‘z. Tarjima ustuni javob kaliti sifatida yashirilishi mumkin.`;
    table.classList.toggle("hide-uz", !showUz.checked);
  }

  sel.addEventListener("change", render);
  showUz.addEventListener("change", render);
  document.getElementById("printBtn").addEventListener("click", () => window.print());
  render();
}

main().catch(() => {
  document.getElementById("info").textContent = "Ma’lumot yuklanmadi.";
});
