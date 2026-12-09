"""Merge the downloaded HSK 3.0 band 1-3 CSVs into one word list."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
rows = []
for band in (1, 2, 3):
    path = ROOT / "data" / f"hsk30-band{band}.csv"
    with path.open(encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f):
            rows.append({
                "word_id": r["id"],
                "hsk_level": int(r["band"]),
                "word": r["word"],
                "pinyin_source": r["pinyin"],
                "official_entry": r["official_entry"],
                "official_pinyin": r["official_pinyin"],
            })

out_csv = ROOT / "data" / "hsk30-words-1-3.csv"
with out_csv.open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0]))
    w.writeheader()
    w.writerows(rows)

out_jsonl = ROOT / "data" / "hsk30-words-1-3.jsonl"
out_jsonl.write_text(
    "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
    encoding="utf-8",
)
print(f"rows={len(rows)} unique_words={len({r['word'] for r in rows})}")
