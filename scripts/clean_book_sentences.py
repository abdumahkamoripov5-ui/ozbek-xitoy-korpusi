"""Clean the OCR sentence candidates and build the textbook sentence list.

Input : data/book/sentences-candidates.jsonl   (scripts/extract_book_sentences.py)
Output: data/book/sentences-clean.jsonl

Per sentence:
  * remove speaker labels ("小明：", "A：") and the example label "例如："
    (the example text itself is kept);
  * drop fill-in-the-blank placeholders (contain "·" or "…");
  * remove spaces inside Chinese text and standardize ASCII punctuation;
  * keep only real sentences: >= 4 Han characters, ends with 。？！, no Latin
    letters or digits; OCR confidence >= 0.6;
  * de-duplicate on the cleaned text;
  * pinyin is regenerated with pypinyin (tone marks) — OCR pinyin is unreliable.
"""
import json
import re
from pathlib import Path

from pypinyin import Style, pinyin

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "book" / "sentences-candidates.jsonl"
OUT = ROOT / "data" / "book" / "sentences-clean.jsonl"

LABEL = re.compile(r"^(?:例如|比如|[一-鿿]{1,3})[：:]\s*")
HAN = re.compile(r"[一-鿿]")
PUNCT = str.maketrans({"?": "？", "!": "！", ",": "，", ";": "；", ":": "：", " ": ""})


def normalize(text):
    text = LABEL.sub("", text.strip())
    text = text.translate(PUNCT)
    text = re.sub(r"\s+", "", text)
    return text


def valid(text):
    return (len(HAN.findall(text)) >= 4
            and re.search(r"[。？！]$", text)
            and not re.search(r"[A-Za-z0-9·…]", text))


def main():
    rows = [json.loads(l) for l in SRC.read_text(encoding="utf-8").splitlines() if l.strip()]
    seen, out = set(), []
    for r in rows:
        if r["score"] < 0.6:
            continue
        text = normalize(r["zh"])
        if not valid(text) or text in seen:
            continue
        seen.add(text)
        # one syllable per Chinese character; punctuation gets no pinyin
        py = " ".join(pinyin(ch, style=Style.TONE)[0][0] for ch in text if HAN.match(ch))
        out.append({
            "book": r["book"], "page": r["page"], "zh": text, "pinyin": py,
            "en": r.get("en", ""),
        })
    for i, r in enumerate(out, 1):
        r["id"] = f"book-{r['book']}-{i:05d}"
    with OUT.open("w", encoding="utf-8") as f:
        for r in out:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    from collections import Counter
    print(f"clean={len(out)} from {len(rows)} candidates -> {OUT}")
    print(dict(Counter(r["book"] for r in out)))


if __name__ == "__main__":
    main()
