"use strict";
/** GET /sitemap.xml (rewrite -> /api/sitemap) — sitemap for search engines:
 *  the home page plus one crawlable /soz/<word> page per HSK 1–3 word
 *  (2 194 URLs). Generated from lib/hsk_words.json so it stays in sync with
 *  the shipped vocabulary; cached for a day at the edge/browser. */
const { handler } = require("../http");

let HSK_WORDS = {};
try { HSK_WORDS = require("../hsk_words.json"); } catch { HSK_WORDS = {}; }

const ORIGIN = "https://ozbek-xitoy-korpusi.vercel.app";

module.exports = handler(["GET"], async (req, res) => {
  const urls = [`<url><loc>${ORIGIN}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>`];
  for (const word of Object.keys(HSK_WORDS)) {
    urls.push(`<url><loc>${ORIGIN}/soz/${encodeURIComponent(word)}</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>`);
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`;
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.end(xml);
});
