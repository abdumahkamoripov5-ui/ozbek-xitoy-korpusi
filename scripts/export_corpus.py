"""Export corpus.jsonl -> corpus.csv + corpus.xlsx, and write a coverage report.

Coverage: how many sentences each HSK word appears in as target_word,
which words are still uncovered (data/coverage.csv).
"""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
records = [json.loads(l) for l in
           (ROOT / "data" / "corpus.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
fields = ["id", "zh_hans", "pinyin", "uz", "domain", "hsk_level",
          "target_word", "target_word_id", "direction", "audio", "source", "status"]

with (ROOT / "data" / "corpus.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(f, fieldnames=fields)
    w.writeheader()
    for r in records:
        w.writerow({k: ("" if r.get(k) is None else r[k]) for k in fields})

try:
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "corpus"
    ws.append(fields)
    for r in records:
        ws.append(["" if r.get(k) is None else r[k] for k in fields])
    wb.save(ROOT / "data" / "corpus.xlsx")
    xlsx_ok = "corpus.xlsx OK"
except Exception as e:  # openpyxl is optional; CSV/JSONL remain the masters
    xlsx_ok = f"corpus.xlsx SKIPPED ({e})"

words = [json.loads(l) for l in
         (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines()]
counts = Counter(r["target_word"] for r in records)
level_of = {}
for w in words:
    level_of.setdefault(w["word"], w["hsk_level"])

with (ROOT / "data" / "coverage.csv").open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f)
    w.writerow(["word", "hsk_level", "sentences_as_target"])
    for word in sorted(level_of, key=lambda x: (level_of[x], x)):
        w.writerow([word, level_of[word], counts.get(word, 0)])

# Count only HSK 1-3 list words; textbook-only target words are not in level_of.
covered = sum(1 for w in level_of if counts.get(w, 0) > 0)
print(f"records={len(records)} {xlsx_ok}")
print(f"words covered: {covered}/{len(level_of)}")
print("by_level:", dict(Counter(r['hsk_level'] for r in records)))
print("by_domain:", dict(Counter(r["domain"] for r in records)))
print("with_audio:", sum(1 for r in records if r.get("audio")))
