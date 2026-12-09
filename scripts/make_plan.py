"""Build the 10,000-sentence production plan.

Every unique word gets 4 sentences; the remaining quota is spread evenly
across the whole list. Domains rotate deterministically so every field is
covered. Output: data/plan-10000.csv (one row = one sentence to write).
"""
import csv
import json
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOMAINS = [
    "kundalik", "oila_shaxsiy", "talim", "ish_kasb",
    "biznes_savdo", "qurilish_texnika", "sogliq", "sayohat_transport",
    "qishloq_xojaligi", "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
]
TARGET = 10_000
BATCH_WORDS = 25  # words per generation batch

words = [json.loads(l) for l in
         (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines()]

# Unique words, first (lowest-band) occurrence wins.
unique, seen = [], set()
for r in words:
    if r["word"] not in seen:
        seen.add(r["word"])
        unique.append(r)

base = TARGET // len(unique)            # 4
extra = TARGET - base * len(unique)     # 1224 words get one more sentence
extra_idx = {int(i * len(unique) / extra) for i in range(extra)}

rows = []
for wi, w in enumerate(unique):
    count = base + (1 if wi in extra_idx else 0)
    for slot in range(1, count + 1):
        rows.append({
            "batch": f"batch-{wi // BATCH_WORDS:03d}",
            "word_id": w["word_id"],
            "word": w["word"],
            "pinyin_source": w["pinyin_source"],
            "hsk_level": w["hsk_level"],
            "slot": slot,
            "domain": DOMAINS[(wi * 3 + slot * 5) % len(DOMAINS)],
            "zh": "",
            "uz": "",
        })

assert len(rows) == TARGET, len(rows)
out = ROOT / "data" / "plan-10000.csv"
with out.open("w", encoding="utf-8-sig", newline="") as f:
    wr = csv.DictWriter(f, fieldnames=list(rows[0]))
    wr.writeheader()
    wr.writerows(rows)

print(f"unique_words={len(unique)} sentences={len(rows)}")
print("by_level:", dict(Counter(r["hsk_level"] for r in rows)))
print("batches:", len({r["batch"] for r in rows}))
