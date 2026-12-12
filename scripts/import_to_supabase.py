"""Import the local corpus (data/corpus.jsonl + data/additions.jsonl) into
Supabase `pairs` — safely, idempotently, with a backup and error report.

Usage (from repo root):
    python scripts/import_to_supabase.py                # dry-run plan only
    python scripts/import_to_supabase.py --apply        # real import
    SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY must be in the environment
    for --apply (service_role is server-side only; never paste it into
    code, the frontend, or git — see .env.example).

Behaviour:
  * Default is a DRY RUN: validates rows locally, reports counts, writes
    nothing anywhere.
  * --apply first backs up the current `pairs` table to
    backups/pairs-<timestamp>.json (full paginated export) and only then
    inserts missing rows. Re-running skips rows whose normalized Chinese
    text (zh_norm, same rules as lib/validate.js / schema.sql) already
    exists as pending/approved — no duplicates are created.
  * Imported corpus rows are status='approved' but reviewed_by=NULL, i.e.
    checked=false in the UI. Nothing is marked human-verified by import.
  * Per-row failures (e.g. a race with the unique index) are collected into
    backups/import-errors-<timestamp>.csv; the batch continues.
"""
import argparse
import csv
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from segment import segment, sentence_hsk  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
BACKUPS = ROOT / "backups"
CORPUS_LICENSE = "AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)"
CORPUS_SOURCE = "AI sintetik (HSK 3.0 so‘zlari asosida)"
USER_LICENSE = "Foydalanuvchi hissasi (CC BY 4.0)"
DOMAINS = {
    "kundalik", "oila_shaxsiy", "talim", "ish_kasb", "biznes_savdo",
    "qurilish_texnika", "sogliq", "sayohat_transport", "qishloq_xojaligi",
    "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
}
BATCH = 500


def normalize_zh(t):
    return re.sub(r"[\s，。？！、；：,.?!;:]", "", (t or "").lower())


def normalize_uz(t):
    out = (t or "").lower()
    for ch in "ʻʼ‘’`´":
        out = out.replace(ch, "'")
    return re.sub(r"\s+", " ", out).strip()


def normalize_pinyin(t):
    decomposed = unicodedata.normalize("NFD", (t or "").lower())
    stripped = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
    stripped = stripped.replace("ü", "u")
    return re.sub(r"\s+", " ", stripped).strip()


def build_row(rec, origin):
    """Local (corpus/additions) record -> pairs insert row. reviewed_by is
    deliberately absent (NULL): import never claims human verification."""
    zh = (rec.get("zh_hans") or "").strip()
    uz = (rec.get("uz") or "").strip()
    if origin == "user":
        source = (rec.get("source_text") or "Foydalanuvchi qo‘shdi").strip()
        license_ = USER_LICENSE
    else:
        source, license_ = CORPUS_SOURCE, CORPUS_LICENSE
    domain = rec.get("domain") or ""
    return {
        "zh": zh,
        "zh_seg": rec.get("zh_seg") or segment(zh),
        "zh_norm": normalize_zh(zh),
        "pinyin": rec.get("pinyin", ""),
        "pinyin_norm": normalize_pinyin(rec.get("pinyin", "")),
        "uz": uz,
        "uz_norm": normalize_uz(uz),
        "hsk": rec.get("hsk") or rec.get("hsk_level") or sentence_hsk(zh),
        "domain": domain if domain in DOMAINS else None,
        "target_word": rec.get("target_word") or None,
        "source": source,
        "license": license_,
        "audio_url": rec.get("audio"),
        "status": "approved",
    }


def load_local_records():
    out = []
    for path, origin in ((ROOT / "data" / "corpus.jsonl", "corpus"),
                         (ROOT / "data" / "additions.jsonl", "user")):
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.strip():
                out.append((json.loads(line), origin))
    return out


def validate_row(row):
    if not re.search(r"[一-鿿]", row["zh"]):
        return "zh has no Han character"
    if not row["uz"]:
        return "uz is empty"
    if not row["source"]:
        return "source is empty"
    if row["hsk"] is not None and row["hsk"] not in (1, 2, 3):
        return "hsk out of range"
    return None


def dedupe(rows):
    """Keep first row per zh_norm; return (unique, duplicate_count)."""
    seen, unique, dups = set(), [], 0
    for row in rows:
        if row["zh_norm"] in seen:
            dups += 1
            continue
        seen.add(row["zh_norm"])
        unique.append(row)
    return unique, dups


# ------------------------- Supabase REST client -------------------------
class Supabase:
    def __init__(self):
        self.url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
        self.key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
        if not self.url or not self.key:
            raise SystemExit("SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY env kerak (.env.example ga qarang)")

    def request(self, path, method="GET", body=None, prefer=None):
        headers = {"apikey": self.key, "Authorization": f"Bearer {self.key}",
                   "Accept": "application/json", "Content-Type": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                text = resp.read().decode("utf-8")
                return resp.status, json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            try:
                return e.code, json.loads(text)
            except Exception:
                return e.code, {"message": text[:300]}

    def all_pairs_norms(self):
        norms, offset = set(), 0
        while True:
            status, data = self.request(
                f"/rest/v1/pairs?select=zh_norm,status&limit=1000&offset={offset}")
            if status != 200 or not isinstance(data, list):
                raise SystemExit(f"Backup/eksport xatosi: HTTP {status}")
            for r in data:
                if r.get("status") in ("pending", "approved") and r.get("zh_norm"):
                    norms.add(r["zh_norm"])
            if len(data) < 1000:
                return norms
            offset += 1000

    def backup_pairs(self, stamp):
        BACKUPS.mkdir(exist_ok=True)
        rows, offset = [], 0
        while True:
            status, data = self.request(
                f"/rest/v1/pairs?select=*&order=id.asc&limit=1000&offset={offset}")
            if status != 200 or not isinstance(data, list):
                raise SystemExit(f"Backup xatosi: HTTP {status} — import to‘xtatildi")
            rows.extend(data)
            if len(data) < 1000:
                break
            offset += 1000
        path = BACKUPS / f"pairs-{stamp}.json"
        path.write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
        return path, len(rows)

    def insert_batch(self, rows):
        return self.request("/rest/v1/pairs", method="POST", body=rows, prefer="return=minimal")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="real import (default: dry-run)")
    ap.add_argument("--limit", type=int, default=0, help="only first N local rows (testing)")
    args = ap.parse_args(argv)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    records = load_local_records()
    if args.limit:
        records = records[:args.limit]
    rows, invalid = [], []
    for rec, origin in records:
        row = build_row(rec, origin)
        err = validate_row(row)
        if err:
            invalid.append({"zh": row["zh"][:80], "error": err})
        else:
            rows.append(row)
    rows, local_dups = dedupe(rows)
    print(f"local rows={len(records)} valid={len(rows) + local_dups} "
          f"invalid={len(invalid)} local-duplicates={local_dups}")

    if not args.apply:
        print("DRY RUN — hech narsa yozilmadi. Haqiqiy import: --apply bilan")
        if invalid[:5]:
            print("invalid examples:", invalid[:5])
        return 0

    sb = Supabase()
    backup_path, backup_count = sb.backup_pairs(stamp)
    print(f"backup: {backup_path} ({backup_count} existing rows)")

    existing = sb.all_pairs_norms()
    todo = [r for r in rows if r["zh_norm"] not in existing]
    skipped = len(rows) - len(todo)
    print(f"already in DB (skipped)={skipped} to insert={len(todo)}")

    errors = list(invalid)
    inserted = 0
    for i in range(0, len(todo), BATCH):
        batch = todo[i:i + BATCH]
        status, data = sb.insert_batch(batch)
        if status in (200, 201):
            inserted += len(batch)
            print(f"  batch {i // BATCH + 1}: +{len(batch)} (total {inserted})")
            continue
        # Batch failed (e.g. one duplicate raced in): fall back per-row so a
        # single bad row never blocks the rest of the corpus.
        print(f"  batch at {i} failed HTTP {status}; per-row retry…")
        for row in batch:
            s2, d2 = sb.insert_batch([row])
            if s2 in (200, 201):
                inserted += 1
            else:
                code = (d2 or {}).get("code") if isinstance(d2, dict) else None
                errors.append({"zh": row["zh"][:80],
                               "error": f"HTTP {s2} code={code} {str(d2)[:200]}"})
    BACKUPS.mkdir(exist_ok=True)
    err_path = BACKUPS / f"import-errors-{stamp}.csv"
    with err_path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["zh", "error"])
        for e in errors:
            w.writerow([e["zh"], e["error"]])
    print(f"SUMMARY inserted={inserted} skipped_existing={skipped} "
          f"errors={len(errors)} backup_rows={backup_count}")
    print(f"errors report: {err_path}")
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
