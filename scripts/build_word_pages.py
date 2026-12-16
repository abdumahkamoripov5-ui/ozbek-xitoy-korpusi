"""Build site/word_index.json: one entry per HSK word for the word page (word.html).

Each entry has:
  - level, pinyin, pos, gloss_en, lesson  (from data/hsk-textbook-words.jsonl,
    falling back to data/hsk30-words-1-3.jsonl for words not in the textbook)
  - components: a rule-based breakdown of the word into the longest HSK
    words/characters it contains (學生 -> 学 + 生). Unknown characters are
    marked so the page can say "noma'lum". This is an automatic analysis
    from the dictionary, not a linguistic annotation.
  - examples: up to 5 corpus sentences that use the word (approved first),
    with audio path and status. Sentences with status draft_ai are AI
    translations that have not been checked and are labelled as such.

Run:  python scripts/build_word_pages.py
"""
import json
import re
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_EXAMPLES = 5


def read_jsonl(path):
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line:
            out.append(json.loads(line))
    return out


def first_alt(s):
    """'爸爸|爸' -> '爸爸'; 'bàba|bà' -> 'bàba'."""
    return (s or "").split("|")[0].strip()


# Pinyin quality: a value is usable only if it is letters/tone marks/spaces, has at least one
# tone-marked vowel, and has no brackets. Textbook OCR sometimes produced values like 'pp' (大),
# 'ix' (下), 'li' (里) or 'opz 1x' (洗澡); those are rejected in favour of the official list.
PINYIN_CHARS = re.compile(r"^[a-zA-ZüÜ'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛ ]+$")
TONED_VOWEL = re.compile(r"[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛ]")

def valid_pinyin(s):
    s = (s or "").strip()
    return bool(s) and bool(PINYIN_CHARS.match(s)) and bool(TONED_VOWEL.search(s))

def pick_pinyin(textbook, official):
    """Official HSK 3.0 value wins when it is valid. The textbook value is used only when it
    spells the same syllables (ignoring spaces and case), because then it keeps the spaced
    form the page colours by tone. A valid textbook value is the fallback when there is no official one."""
    tb, off = (textbook or "").strip(), (official or "").strip()
    key = lambda x: re.sub(r"\s+", "", x).lower()
    if valid_pinyin(off):
        return tb if valid_pinyin(tb) and key(tb) == key(off) else off
    if valid_pinyin(tb):
        return tb
    # last resort: drop bracketed variants such as "men (péngyoumen)" -> "men"
    return re.sub(r"\s*\(.*?\)", "", (off or tb)).strip()


def segment(word, lexicon):
    """Greedy longest-match from the left. Returns [{'t', 'known'}]."""
    parts, i = [], 0
    while i < len(word):
        match = None
        for j in range(len(word), i, -1):
            if word[i:j] in lexicon:
                match = word[i:j]
                break
        if match is None:
            parts.append({"t": word[i], "known": False})
            i += 1
        else:
            parts.append({"t": match, "known": True})
            i += len(match)
    return parts


def main():
    textbook = read_jsonl(ROOT / "data" / "hsk-textbook-words.jsonl")
    hsk30 = read_jsonl(ROOT / "data" / "hsk30-words-1-3.jsonl")
    corpus = read_jsonl(ROOT / "data" / "corpus.jsonl")

    info = {}
    for w in hsk30:
        word = w["word"]
        info[word] = {"level": w.get("hsk_level"), "pinyin": pick_pinyin("", first_alt(w.get("official_pinyin") or w.get("pinyin_source"))),
                      "pos": "", "gloss_en": "", "lesson": None}
    for w in textbook:  # textbook data wins for pos, gloss and lesson; pinyin is checked first
        word = w["word"]
        cur = info.get(word, {})
        info[word] = {"level": w.get("level") or cur.get("level"),
                      "pinyin": pick_pinyin(w.get("pinyin") or "", cur.get("pinyin", "")),
                      "pos": w.get("pos", ""), "gloss_en": (w.get("gloss_en", "") or "").replace("o,clok", "o'clock"),
                      "lesson": w.get("lesson")}

    # Lexicon for segmentation: every HSK word plus every single character we know.
    lexicon = set(info)
    lexicon.update(ch for word in info for ch in word if len(word) == 1)

    examples = {}
    for r in corpus:
        zh = r.get("zh_hans") or ""
        if not zh:
            continue
        ex = {"id": r.get("uid") or r.get("id"), "zh": zh, "pinyin": r.get("pinyin", ""),
              "uz": r.get("uz", ""), "audio": r.get("audio") or "",
              "status": r.get("status", "")}
        target = r.get("target_word")
        if target:
            examples.setdefault(target, []).append(ex)

    def rank(ex):
        return 0 if ex["status"] == "approved" else 1

    words_out = {}
    for word, meta in info.items():
        cands = sorted(examples.get(word, []), key=rank)
        if len(cands) < MAX_EXAMPLES:
            # also sentences that contain the word but were tagged with another target
            seen = {c["id"] for c in cands}
            extra = [ex for r_id, lst in examples.items() if r_id != word for ex in lst
                     if word in ex["zh"] and ex["id"] not in seen]
            cands += sorted(extra, key=rank)
        cands = cands[:MAX_EXAMPLES]
        comps = segment(word, lexicon) if len(word) > 1 else []
        if len(comps) == 1 and len(word) > 1:
            # not splittable into smaller HSK words: show its characters instead
            comps = [{"t": ch, "known": ch in info} for ch in word]
        for c in comps:
            ci = info.get(c["t"])
            if ci:
                c["p"] = ci["pinyin"]
                c["g"] = ci["gloss_en"]
        words_out[word] = {**meta, "components": comps, "examples": cands}

    out = {
        "generated": date.today().isoformat(),
        "count": len(words_out),
        "words": words_out,
    }
    dest = ROOT / "site" / "word_index.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    with_ex = sum(1 for w in words_out.values() if w["examples"])
    print(f"site/word_index.json words={len(words_out)} with_examples={with_ex} bytes={dest.stat().st_size}")

    build_char_index(corpus, info, examples)
    build_corpus_stats()


def is_cjk(ch):
    return "㐀" <= ch <= "鿿"


def build_char_index(corpus, info, examples):
    """site/char_index.json: one entry per Chinese character that appears in the
    corpus. For a character: the HSK words that contain it (compounds), its own
    meaning if it is a listed word, and up to 5 example sentences."""
    chars = set()
    for r in corpus:
        chars.update(ch for ch in (r.get("zh_hans") or "") if is_cjk(ch))

    compounds = {}
    for word in info:
        if len(word) > 1:
            for ch in set(word):
                compounds.setdefault(ch, []).append(word)

    sentence_rows = []
    for r in corpus:
        zh = r.get("zh_hans") or ""
        if zh:
            sentence_rows.append({"id": r.get("uid") or r.get("id"), "zh": zh, "pinyin": r.get("pinyin", ""),
                                  "uz": r.get("uz", ""), "audio": r.get("audio") or "",
                                  "status": r.get("status", "")})

    def rank(ex):
        return 0 if ex["status"] == "approved" else 1

    # collect sentences per character (approved first), stop at 5 each
    per_char = {}
    for ex in sorted(sentence_rows, key=rank):
        for ch in set(ex["zh"]):
            if is_cjk(ch):
                lst = per_char.setdefault(ch, [])
                if len(lst) < MAX_EXAMPLES:
                    lst.append(ex)

    out_chars = {}
    for ch in sorted(chars):
        meta = info.get(ch, {})
        words_with = sorted(compounds.get(ch, []), key=lambda w: (len(w), w))[:30]
        out_chars[ch] = {
            "level": meta.get("level"),
            "pinyin": meta.get("pinyin", ""),
            "pos": meta.get("pos", ""),
            "gloss_en": meta.get("gloss_en", ""),
            "lesson": meta.get("lesson"),
            "compounds": words_with,
            "examples": per_char.get(ch, []),
        }
    dest = ROOT / "site" / "char_index.json"
    dest.write_text(json.dumps({"generated": date.today().isoformat(), "count": len(out_chars),
                                "chars": out_chars}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"site/char_index.json chars={len(out_chars)} bytes={dest.stat().st_size}")




def build_corpus_stats():
    """site/corpus_stats.json: home-page numbers computed from the release corpus
    (data.json rows), so the home page shows what the corpus really contains."""
    rows = json.loads((ROOT / "site" / "data.json").read_text(encoding="utf-8"))
    tokens, with_audio, checked, by_hsk = set(), 0, 0, {}
    for r in rows:
        tokens.update(t for t in (r.get("zh_seg") or "").split() if t)
        uid = r.get("uid") or ""
        audio = r.get("audio") or (f"audio/{uid}.mp3" if uid.startswith(("uzhz-", "book-")) else "")
        if audio and (ROOT / audio).exists():
            with_audio += 1
        if r.get("checked"):
            checked += 1
        level = f"HSK {r.get('hsk')}" if r.get("hsk") else "Darajasiz"
        by_hsk[level] = by_hsk.get(level, 0) + 1
    out = {
        "generated": date.today().isoformat(),
        "total": len(rows),
        "unique_words": len(tokens),
        "with_audio": with_audio,
        "checked": checked,
        "by_hsk": by_hsk,
    }
    dest = ROOT / "site" / "corpus_stats.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"site/corpus_stats.json {out}")


if __name__ == "__main__":
    main()
