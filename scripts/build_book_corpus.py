"""Rebuild data/corpus.jsonl around the HSK 1-3 student books.

Sources in the new corpus
  1. Book sentences (data/book/sentences-final.jsonl, OCR of the scanned books,
     cleaned by clean_book_sentences.py / filtered for lesson notes) with the
     Uzbek translation from data/book/uz-batch-*.json. Translations are
     machine-made (AI) and NOT human-checked: checked = false.
  2. The earlier AI-synthetic sentences (data/corpus.jsonl rows that are not
     book rows) are kept as an additional source. Their domain label is
     dropped: the corpus is no longer organised by topic/domain.

Rows with an empty translation (fragments the translator could not turn into a
meaningful sentence) are excluded.

Usage (from repo root):  python scripts/build_book_corpus.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AI_EXTRA = ROOT / "data" / "ai-extra.jsonl"  # the 10 000 original AI rows (kept as the extra source)
CORPUS = ROOT / "data" / "corpus.jsonl"  # output
FINAL = ROOT / "data" / "book" / "sentences-final.jsonl"
BATCHES = sorted((ROOT / "data" / "book").glob("uz-batch-*.json"))
OUT_BOOK = ROOT / "data" / "book" / "sentences-translated.jsonl"

BOOK_SOURCE = "HSK标准教程 1–3 (kitob matni, OCR; o‘zbekcha tarjima AI)"
AI_SOURCE = "AI sintetik (HSK 3.0 so‘zlari asosida)"
BOOK_LICENSE = "Kitob matni: HSK标准教程 (manba); tarjima: AI, tekshirilmagan"


def load_target_index():
    """word -> (lesson_id, hsk_level), from the HSK word list and textbook lessons.

    A book sentence gets the longest HSK word it contains, preferring words of
    the same level as the sentence's book (so the lesson filter can find it)."""
    words = [json.loads(l) for l in (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
    lessons = json.loads((ROOT / "lib" / "hsk_lessons.json").read_text(encoding="utf-8"))
    lesson_of = {}
    for les in lessons:
        for w in les["words"]:
            lesson_of.setdefault(w, les["id"])
    level_of = {w["word"]: w["hsk_level"] for w in words}
    return sorted(level_of, key=len, reverse=True), level_of, lesson_of


def pick_target(zh, book_level, index):
    ordered, level_of, lesson_of = index
    found = [w for w in ordered if w in zh]
    if not found:
        return ""
    same = [w for w in found if level_of[w] == book_level]
    return (same or found)[0]


def load_translations():
    tr = {}
    for f in BATCHES:
        tr.update(json.loads(f.read_text(encoding="utf-8")))
    return tr


def main():
    tr = load_translations()
    index = load_target_index()
    book_rows = []
    for r in (json.loads(l) for l in FINAL.read_text(encoding="utf-8").splitlines() if l.strip()):
        uz = tr.get(r["id"].split("-")[-1], "").strip()
        if not uz:
            continue
        book_rows.append({
            "id": r["id"],
            "zh_hans": r["zh"],
            "pinyin": r["pinyin"],
            "uz": uz,
            "hsk_level": int(r["book"][-1]),
            "target_word": pick_target(r["zh"], int(r["book"][-1]), index),
            "direction": "both",
            "audio": None,
            "source": BOOK_SOURCE,
            "license": BOOK_LICENSE,
            "status": "approved",
            "checked": False,
            "origin": "book",
        })
    OUT_BOOK.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in book_rows),
                        encoding="utf-8")

    ai_rows = []
    for r in (json.loads(l) for l in AI_EXTRA.read_text(encoding="utf-8").splitlines() if l.strip()):
        if r.get("id", "").startswith("book-"):
            continue  # old book rows are replaced by the new ones above
        # Only the original 10 000 AI sentences are kept as the extra source; the
        # 110 earlier AI "textbook-style" sentences were not taken from the books.
        if r.get("id", "").startswith("book-"):
            continue
        r = {k: v for k, v in r.items() if k != "domain"}
        r["source"] = AI_SOURCE
        r["origin"] = "ai"
        ai_rows.append(r)

    with CORPUS.open("w", encoding="utf-8", newline="") as f:
        for r in book_rows + ai_rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"book={len(book_rows)} ai={len(ai_rows)} total={len(book_rows) + len(ai_rows)} -> {CORPUS}")


if __name__ == "__main__":
    main()
