"""Extract candidate Chinese sentences (with pinyin and English) from the OCR
output of the HSK student books (data/ocr/<book>/page-XXXX.json).

Output: data/book/sentences-candidates.jsonl, one candidate per line:
    {"book": "hsk1", "page": 43, "zh": "你是哪国人？", "pinyin": "", "en": "", "score": 0.87}

Heuristics (deliberately conservative — review before use):
  * keep a line only if it has >= 4 Han characters and ends with sentence
    punctuation (。！？?!) after stripping the speaker/number prefixes
    ("A：", "B：", "（1）", "1.");
  * drop lines that contain Latin letters (headings, English, pinyin);
  * a pinyin line directly below is attached as "pinyin", an English line
    below that as "en";
  * scores below 0.7 are kept but flagged in "score" for manual review.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OCR = ROOT / "data" / "ocr"
OUT = ROOT / "data" / "book" / "sentences-candidates.jsonl"

HAN = re.compile(r"[一-鿿]")
LATIN = re.compile(r"[A-Za-z]")
PREFIX = re.compile(r"^\s*(?:[A-Za-z]\s*[：:]\s*|（\d+）\s*|\(\d+\)\s*|\d+[.、]\s*)")
END = re.compile(r"[。！？?!]\s*$")
PINYIN = re.compile(r"[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]|^[a-zü ,.'?!]+$", re.IGNORECASE)


def clean(text):
    return PREFIX.sub("", text).strip()


def read_pages(book):
    for f in sorted((OCR / book).glob("page-*.json")):
        yield json.loads(f.read_text(encoding="utf-8"))


def candidates(book):
    for page in read_pages(book):
        lines = sorted(page["lines"], key=lambda l: (l["box"][0][1], l["box"][0][0]))
        for i, l in enumerate(lines):
            text = clean(l["text"])
            # A real sentence starts with a Chinese character; fragments that begin
            # with punctuation or a continuation of a line-wrapped sentence do not.
            if (len(HAN.findall(text)) < 4 or LATIN.search(text) or not END.search(text)
                    or not HAN.match(text)):
                continue
            pinyin = en = ""
            if i + 1 < len(lines):
                nxt = lines[i + 1]["text"].strip()
                if PINYIN.search(nxt) and not HAN.search(nxt):
                    pinyin = nxt
                    if i + 2 < len(lines):
                        en_line = lines[i + 2]["text"].strip()
                        if LATIN.search(en_line) and not HAN.search(en_line):
                            en = en_line
            yield {"book": book, "page": page["page"], "zh": text,
                   "pinyin": pinyin, "en": en, "score": l["score"]}


def main():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    n = 0
    seen = set()
    with OUT.open("w", encoding="utf-8") as f:
        for book in ["hsk1", "hsk2", "hsk3"]:
            for c in candidates(book):
                if c["zh"] in seen:  # same sentence printed twice in a book
                    continue
                seen.add(c["zh"])
                f.write(json.dumps(c, ensure_ascii=False) + "\n")
                n += 1
    print(f"candidates={n} -> {OUT}")


if __name__ == "__main__":
    main()
