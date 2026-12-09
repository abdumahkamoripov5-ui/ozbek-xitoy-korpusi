"""Export the approved corpus to supabase/seed_pairs.csv for Supabase import.

Columns match the pairs table in supabase/schema.sql. zh_seg is segmented
with scripts/segment.py; hsk is the highest word level in the sentence.
"""
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from segment import segment, sentence_hsk  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LICENSE = "AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)"
SOURCE = "AI sintetik (HSK 3.0 so‘zlari asosida)"

records = [json.loads(l) for l in
           (ROOT / "data" / "corpus.jsonl").read_text(encoding="utf-8").splitlines() if l.strip()]
additions_path = ROOT / "data" / "additions.jsonl"
if additions_path.exists():
    records += [json.loads(l) for l in
                additions_path.read_text(encoding="utf-8").splitlines() if l.strip()]

out = ROOT / "supabase" / "seed_pairs.csv"
out.parent.mkdir(exist_ok=True)
with out.open("w", encoding="utf-8-sig", newline="") as f:
    w = csv.writer(f)
    w.writerow(["zh", "zh_seg", "pinyin", "uz", "hsk", "domain", "source", "license", "status"])
    for r in records:
        w.writerow([r["zh_hans"], segment(r["zh_hans"]), r["pinyin"], r["uz"],
                    sentence_hsk(r["zh_hans"]), r["domain"], SOURCE, LICENSE, "approved"])
print(f"seed rows={len(records)} -> {out}")
