"use strict";
/** Greedy longest-match segmentation against the HSK 1–3 word list
 *  (lib/hsk_words.json: word -> lowest HSK band), mirroring scripts/segment.py
 *  fallback behaviour. Used server-side to fill zh_seg / hsk for submissions. */
let WORDS = null;
function words() {
  if (!WORDS) {
    try { WORDS = require("./hsk_words.json"); } catch { WORDS = {}; }
  }
  return WORDS;
}
const HAN = /[\u4e00-\u9fff]/;

function segmentTokens(zh) {
  const dict = words();
  const keys = Object.keys(dict);
  const maxLen = keys.reduce((m, w) => Math.max(m, w.length), 1);
  const out = [];
  let i = 0;
  while (i < zh.length) {
    if (!HAN.test(zh[i])) { i += 1; continue; }
    let hit = null;
    for (let ln = Math.min(maxLen, zh.length - i); ln >= 2; ln--) {
      const t = zh.slice(i, i + ln);
      if (dict[t]) { hit = t; break; }
    }
    if (hit) { out.push(hit); i += hit.length; }
    else { out.push(zh[i]); i += 1; }
  }
  return out;
}

function segment(zh) { return segmentTokens(zh).join(" "); }

function sentenceHsk(zh) {
  const dict = words();
  const found = segmentTokens(zh).filter(t => dict[t]).map(t => dict[t]);
  return found.length ? Math.max(...found) : 1;
}

function makePinyin(zh) {
  try {
    // Optional dependency (package.json: pinyin-pro). Lazy require so tests
    // and environments without it still work; callers may supply pinyin.
    const { pinyin } = require("pinyin-pro");
    return pinyin(zh, { toneType: "symbol" }).replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

module.exports = { segment, segmentTokens, sentenceHsk, makePinyin };
