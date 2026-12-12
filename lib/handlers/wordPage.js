"use strict";
/** GET /soz/:word (Vercel rewrite -> /api/word?word=:word) — server-rendered,
 *  crawlable word page for search engines (Google/Yandex): the HSK word, its
 *  pinyin, example sentences with Uzbek translations, meta and audio.
 *  Plain HTML with no JS so crawlers and no-JS browsers get full content.
 *  This is the programmatic-SEO surface: 2 194 HSK words = 2 194 indexable
 *  pages for queries like "学生 o'zbekcha tarjimasi" that today have almost
 *  no Uzbek-Chinese results anywhere. */
const { handler, rateLimit, firstParam } = require("../http");
const { queryPairs } = require("../search");
const { makePinyin } = require("../segment");

let HSK_WORDS = {};
try { HSK_WORDS = require("../hsk_words.json"); } catch { HSK_WORDS = {}; }

const ORIGIN = "https://ozbek-xitoy-korpusi.vercel.app";
const RAW_AUDIO = "https://raw.githubusercontent.com/abdumahkamoripov5-ui/ozbek-xitoy-korpusi/main/";

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function audioUrl(row) {
  const a = row.audio || row.audio_url;
  if (!a) return null;
  return a.startsWith("http") ? a : RAW_AUDIO + a.replace(/^\/+/, "");
}

const CSS = `
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;background:#f6f2ea;color:#1b1712;line-height:1.6}
main{max-width:780px;margin:0 auto;padding:28px 20px 48px}
a{color:#8f2a1d}
.word{font-size:44px;font-weight:700;margin:0}
.pin{color:#12736a;font-size:18px;margin:2px 0 6px}
.badge{display:inline-block;padding:3px 12px;border:1px solid #d3c4a3;border-radius:999px;background:#fff;font-size:12.5px;margin:2px 6px 2px 0}
ul{list-style:none;padding:0}
li{background:#fff;border:1px solid #e6ddc9;border-radius:14px;padding:16px 20px;margin:12px 0}
.zh{font-size:20px;font-weight:650;margin:0}
.pinyin{color:#12736a;font-style:italic;margin:2px 0 0}
.uz{margin:8px 0 0;font-size:16.5px}
.meta{color:#655e50;font-size:12.5px;margin:10px 0 0}
audio{margin-top:10px;width:min(320px,100%)}
.cta{display:inline-block;margin-top:18px;padding:11px 22px;border-radius:10px;background:#bc3b2a;color:#fff;text-decoration:none;font-weight:650}
@media (prefers-color-scheme:dark){body{background:#141210;color:#f3ecdd}li{background:#211d1a;border-color:#3b342c}.badge{background:#211d1a;border-color:#574b3b}.pin{color:#63c4b4}.meta{color:#bdb19c}a{color:#f4a48f}}`;

async function renderWord(req, res) {
  rateLimit(req, "word-read", 60);
  let word = String(firstParam(req.query && req.query.word) || "").trim();
  // Vercel rewrites substitute the percent-encoded path segment into the
  // destination query literally (word=%E5%AD%A6...), so decode when needed.
  // Direct ?word=... requests arrive already decoded — decoding again is a
  // no-op for plain text and safely throws (caught) on malformed input.
  try { word = decodeURIComponent(word); } catch { /* keep raw */ }
  if (!word || word.length > 24 || /[\u0000-\u001f<>"]/.test(word)) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end("<!doctype html><html lang=\"uz\"><head><meta charset=\"utf-8\"><title>Noto‘g‘ri so‘z</title></head><body style=\"font-family:sans-serif;padding:32px\"><h1>Noto‘g‘ri so‘z</h1><p><a href=\"/\">Korpus bosh sahifasi</a></p></body></html>");
    return;
  }
  const han = /[\u4e00-\u9fff]/.test(word);
  const level = HSK_WORDS[word] || null;
  // Whole-token match first (exact segmented word); fall back to substring
  // for rows whose zh_seg is empty (legacy imports).
  let out = await queryPairs(
    { query: { q: word, whole: han ? "1" : "", limit: "20", page: "1" } },
    { statuses: ["approved"] },
  );
  if (!out.pagination.total && han) {
    out = await queryPairs({ query: { q: word, limit: "20", page: "1" } }, { statuses: ["approved"] });
  }
  const rows = out.data;
  const total = out.pagination.total;
  const pinyin = han ? makePinyin(word) : "";
  const titleWord = han ? `${word}${pinyin ? ` (${pinyin})` : ""}` : word;
  const description = han
    ? `${word} so‘zi korpusda ${total} ta gapda ishlatiladi: xitoycha misollar, pinyin, o‘zbekcha tarjima va audio${level ? ` — HSK ${level} darajasi` : ""}.`
    : `${word} bo‘yicha korpusdagi gaplar: o‘zbekcha va xitoycha misollar, pinyin va audio.`;
  const canonical = `${ORIGIN}/soz/${encodeURIComponent(word)}`;
  const examples = rows.map(r => {
    const au = audioUrl(r);
    return `<li><p class="zh">${esc(r.zh)}</p>`
      + (r.pinyin ? `<p class="pinyin">${esc(r.pinyin)}</p>` : "")
      + `<p class="uz">${esc(r.uz)}</p>`
      + (au ? `<audio controls preload="none" src="${esc(au)}"></audio>` : "")
      + `<p class="meta">${esc(r.domain || "")}${r.hsk ? ` · HSK ${r.hsk}` : ""} · Manba: ${esc(r.source || "")}</p></li>`;
  }).join("") || "<li><p>Bu so‘z bo‘yicha tasdiqlangan gaplar topilmadi.</p></li>";
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "DefinedTerm",
    name: word,
    alternateName: pinyin || undefined,
    inLanguage: han ? "zh-CN" : "uz",
    description,
    inDefinedTermSet: level ? `HSK ${level}` : undefined,
  }).replace(/</g, "\\u003c");
  const searchHref = `/?q=${encodeURIComponent(word)}${han ? "&whole=1" : ""}`;
  const html = `<!doctype html>
<html lang="uz">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titleWord)} — o‘zbekcha tarjimasi va gaplar | O‘zbekcha–Xitoycha parallel korpus</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="${total ? "index,follow" : "noindex,follow"}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(titleWord)} — o‘zbekcha tarjima va gaplar">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<script type="application/ld+json">${jsonLd}</script>
<style>${CSS}</style>
</head>
<body>
<main>
<p><a href="/">汉语 ↔ O‘zbekcha parallel korpus</a></p>
<h1 class="word">${esc(word)}</h1>
${pinyin ? `<p class="pin">${esc(pinyin)}</p>` : ""}
<p>${level ? `<span class="badge">HSK ${level}</span>` : ""}<span class="badge">${total.toLocaleString()} ta gap</span></p>
<p>${esc(description)}</p>
<ul>${examples}</ul>
<p><a class="cta" href="${esc(searchHref)}">Korpusdan batafsil qidirish →</a></p>
<p><a href="/">Bosh sahifa</a> · <a href="/?q=${encodeURIComponent(word)}">Qidiruvda ochish</a></p>
</main>
</body>
</html>`;
  res.statusCode = total ? 200 : 404;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.end(html);
}

module.exports = handler(["GET"], renderWord);
