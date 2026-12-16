"use strict";
/* Morphology sections, shared by the main app's views:
 *   Morph.mountWord(root, word)  — word/character analysis (word_index.json, char_index.json)
 *   Morph.mountSheet(root)       — printable worksheet per HSK lesson (hsk_lessons.json)
 * Both are rendered inside the main site (index.html#word/<word>, index.html#sheet),
 * so the site menu and the search state stay where they are. */
(function () {
  const esc = (s) => { const d = document.createElement("div"); d.textContent = s ?? ""; return d.innerHTML; };

  const TONE_MARKS = {
    "ā": [1, "a"], "á": [2, "a"], "ǎ": [3, "a"], "à": [4, "a"],
    "ē": [1, "e"], "é": [2, "e"], "ě": [3, "e"], "è": [4, "e"],
    "ī": [1, "i"], "í": [2, "i"], "ǐ": [3, "i"], "ì": [4, "i"],
    "ō": [1, "o"], "ó": [2, "o"], "ǒ": [3, "o"], "ò": [4, "o"],
    "ū": [1, "u"], "ú": [2, "u"], "ǔ": [3, "u"], "ù": [4, "u"],
    "ǖ": [1, "ü"], "ǘ": [2, "ü"], "ǚ": [3, "ü"], "ǜ": [4, "ü"],
  };
  function toneOf(syllable) {
    for (const ch of syllable.normalize("NFC")) if (TONE_MARKS[ch]) return TONE_MARKS[ch][0];
    return 5;
  }
  function syllables(py) { return (py || "").trim().split(/\s+/).filter(Boolean); }
  function pinyinHtml(py) { return syllables(py).map(s => `<span class="tone-${toneOf(s)}">${esc(s)}</span>`).join(" "); }

  /* Audio: CDN first, GitHub raw second. */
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
    const next = () => { if (i < urls.length) { audio.src = urls[i++]; audio.playbackRate = rate; audio.play().catch(next); } };
    audio.addEventListener("error", next);
    next();
  }

  /* ---------- data ---------- */
  let wordsPromise = null, charsPromise = null, lessonsPromise = null;
  function loadWords() {
    if (!wordsPromise) {
      wordsPromise = fetch("word_index.json").then(r => { if (!r.ok) throw new Error("word_index"); return r.json(); })
        .then(j => j.words || {});
    }
    return wordsPromise;
  }
  function loadChars() {
    if (!charsPromise) {
      charsPromise = fetch("char_index.json").then(r => (r.ok ? r.json() : {})).then(j => j.chars || {}).catch(() => ({}));
    }
    return charsPromise;
  }
  function loadLessons() {
    if (!lessonsPromise) lessonsPromise = fetch("hsk_lessons.json").then(r => r.json());
    return lessonsPromise;
  }
  async function getEntry(word) {
    const words = await loadWords();
    let entry = words[word];
    if ([...word].length === 1) {
      const ch = (await loadChars())[word];
      if (ch) {
        entry = { ...(entry || {}), ...ch,
          ...(entry ? { components: entry.components, examples: entry.examples.length ? entry.examples : ch.examples } : {}) };
      }
    }
    return entry || null;
  }

  /* ---------- word analysis ---------- */
  function componentsHtml(comps) {
    if (!comps || !comps.length) return `<p class="word-note">Tahlil uchun ma’lumot yo‘q.</p>`;
    const pills = comps.map(c => `
      <span class="pill${c.known ? "" : " unknown"}">${esc(c.t)}
        <small>${c.p ? esc(c.p) : "—"}${c.g ? " · " + esc(c.g) : ""}${c.known ? "" : " · noma’lum"}</small>
      </span>`).join("");
    const parts = comps.length > 1 ? comps.map(c => c.t).join(" + ") : "";
    return `${pills}${parts ? `<p class="word-note">Tarkib: ${esc(parts)}</p>` : `<p class="word-note">Bir bo‘lak: lug‘atda bo‘linmaydi.</p>`}`;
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
  function wordHtml(word, entry) {
    const level = entry.level ? `HSK ${entry.level}` : "HSK";
    const lesson = entry.lesson ? `<span class="tag">${entry.lesson}-dars</span>` : "";
    return `
      <div class="word-hero">
        <div class="word-zh">${esc(word)}</div>
        <div>
          <p class="word-title">Morfologik tahlil va misollar</p>
          <div class="word-pinyin py">${pinyinHtml(entry.pinyin)}</div>
          <div class="word-meta">
            <span class="tag">${esc(level)}</span>
            ${entry.pos ? `<span class="tag">${esc(entry.pos)}</span>` : ""}
            ${lesson}
          </div>
          ${entry.gloss_en ? `<p class="word-gloss">${esc(entry.gloss_en)}</p>` : ""}
          <div class="word-tools"><button type="button" class="btn-ghost small" data-print>🖨 Chop etish</button></div>
        </div>
      </div>
      <section class="word-card">
        <h2>Morfologik tahlil</h2>
        <p class="word-note">Avtomatik tahlil: so‘z lug‘atdagi eng uzun mos bo‘laklarga bo‘linadi.</p>
        ${componentsHtml(entry.components)}
      </section>
      ${entry.compounds ? `
      <section class="word-card">
        <h2>Bu belgi ishtirokidagi so‘zlar (${entry.compounds.length})</h2>
        <p class="word-note">Ushbu belgi qatnashgan HSK so‘zlari. Bosing, shu so‘zning tahlili ochiladi.</p>
        ${entry.compounds.map(c => `<a class="pill" href="#word/${encodeURIComponent(c)}" data-morph="${esc(c)}">${esc(c)}</a>`).join("")}
      </section>` : ""}
      <section class="word-card">
        <h2>Misol gaplar (${entry.examples.length})</h2>
        ${examplesHtml(entry.examples)}
      </section>
      <section class="word-card">
        <h2>Ton mashqi</h2>
        ${tonePracticeHtml(entry.examples)}
      </section>`;
  }
  function bindWord(result, entry) {
    result.querySelectorAll("button[data-ex], button[data-tone]").forEach(btn => {
      btn.addEventListener("click", () => {
        const ex = entry.examples[Number(btn.dataset.ex)];
        if (ex) playUrls(audioUrls(ex.audio), Number(btn.dataset.rate));
      });
    });
    result.querySelector("[data-print]")?.addEventListener("click", () => window.print());
  }

  /* Word view: search box + analysis for the word in the route. */
  async function mountWord(root, word) {
    if (!root.dataset.ready) {
      root.dataset.ready = "1";
      root.innerHTML = `
        <form class="word-search" id="wordSearchForm">
          <div class="searchbox"><input id="wordInput" list="wordList" placeholder="Belgi yoki so‘z, masalan 学生" autocomplete="off" aria-label="So‘z"></div>
          <datalist id="wordList"></datalist>
          <button type="submit" class="btn-primary">Ochish</button>
        </form>
        <div id="wordResult" aria-live="polite"></div>`;
      root.querySelector("#wordSearchForm").addEventListener("submit", (e) => {
        e.preventDefault();
        const v = root.querySelector("#wordInput").value.trim();
        if (v) window.openWordView(v);
      });
      loadWords().then(words => {
        root.querySelector("#wordList").innerHTML = Object.keys(words).map(w => `<option value="${esc(w)}"></option>`).join("");
      }).catch(() => {});
    }
    root.querySelector("#wordInput").value = word || "";
    const result = root.querySelector("#wordResult");
    if (!word) { result.innerHTML = `<p class="word-note">So‘zni yuqoridan tanlang yoki kiriting.</p>`; return; }
    result.innerHTML = `<p class="word-note">Yuklanmoqda…</p>`;
    try {
      const entry = await getEntry(word);
      if (!entry) { result.innerHTML = `<p class="word-note">“${esc(word)}” bo‘yicha ma’lumot topilmadi.</p>`; return; }
      result.innerHTML = wordHtml(word, entry);
      bindWord(result, entry);
    } catch (e) {
      result.innerHTML = `<p class="word-note">Ma’lumot yuklanmadi.</p>`;
    }
  }

  /* ---------- worksheet ---------- */
  async function mountSheet(root) {
    if (!root.dataset.ready) {
      root.dataset.ready = "1";
      root.innerHTML = `
        <div class="ws-controls">
          <label>Dars: <select id="sheetLesson"></select></label>
          <label><input type="checkbox" id="sheetShowUz" checked> Tarjimani ko‘rsat (javob kaliti)</label>
          <button type="button" class="btn-ghost small" id="sheetPrint">🖨 Chop etish</button>
        </div>
        <p class="ws-info" id="sheetInfo"></p>
        <div class="ws-table-wrap">
          <table id="sheetTable">
            <thead><tr><th>№</th><th>So‘z</th><th>Pinyin</th><th>Ma’nosi (EN)</th><th>Misol gap</th><th>Tarjima</th></tr></thead>
            <tbody></tbody>
          </table>
        </div>`;
    }
    const sel = root.querySelector("#sheetLesson");
    const showUz = root.querySelector("#sheetShowUz");
    const table = root.querySelector("#sheetTable");
    const info = root.querySelector("#sheetInfo");
    try {
      const [lessons, words] = await Promise.all([loadLessons(), loadWords()]);
      if (!sel.options.length) {
        sel.innerHTML = lessons.map(l => `<option value="${esc(l.id)}">HSK ${l.book}, ${l.lesson ? l.lesson + "-dars: " + esc(l.title) : "qo‘shimcha"}</option>`).join("");
      }
      const render = () => {
        const lesson = lessons.find(l => l.id === sel.value);
        if (!lesson) return;
        let n = 0;
        table.querySelector("tbody").innerHTML = lesson.words.map((w, i) => {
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
        info.textContent = `${n} ta so‘z. Tarjima ustuni javob kaliti sifatida yashirilishi mumkin.`;
        table.classList.toggle("hide-uz", !showUz.checked);
      };
      if (!sel.dataset.bound) {
        sel.dataset.bound = "1";
        sel.addEventListener("change", render);
        showUz.addEventListener("change", render);
        root.querySelector("#sheetPrint").addEventListener("click", () => window.print());
      }
      render();
    } catch (e) {
      info.textContent = "Ma’lumot yuklanmadi.";
    }
  }

  window.Morph = { mountWord, mountSheet, getEntry };
})();
