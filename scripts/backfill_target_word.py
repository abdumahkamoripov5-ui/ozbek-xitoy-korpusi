"""Backfill pairs.target_word in Supabase from the local corpus files.

The original bulk import left target_word NULL on imported rows, which makes
the textbook lesson filter (?lesson=, matched on target_word) miss them.
This script maps zh -> target_word from data/corpus.jsonl (+ additions.jsonl)
and PATCHes rows whose stored value differs. Rows whose zh is not in the
local files (e.g. API-submitted pairs) are left untouched.

Usage (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in env, see .env.example):
    python scripts/backfill_target_word.py            # dry-run plan only
    python scripts/backfill_target_word.py --apply    # real updates
"""
import argparse
import json
import os
import sys
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def local_map():
    m = {}
    for name in ("corpus.jsonl", "additions.jsonl"):
        p = ROOT / "data" / name
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            r = json.loads(line)
            zh = (r.get("zh_hans") or "").strip()
            tw = (r.get("target_word") or "").strip()
            if zh and tw:
                m.setdefault(zh, tw)
    return m


class Supabase:
    def __init__(self):
        self.url = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
        self.key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
        if not self.url or not self.key:
            raise SystemExit("SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY env kerak")

    def request(self, path, method="GET", body=None):
        headers = {"apikey": self.key, "Authorization": f"Bearer {self.key}",
                   "Content-Type": "application/json", "Prefer": "return=minimal"}
        data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status

    def fetch_all(self):
        rows, offset = [], 0
        while True:
            path = f"/rest/v1/pairs?select=id,zh,target_word&order=id.asc&limit=1000&offset={offset}"
            req = urllib.request.Request(self.url + path, headers={
                "apikey": self.key, "Authorization": f"Bearer {self.key}"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                page = json.loads(resp.read())
            rows.extend(page)
            if len(page) < 1000:
                return rows
            offset += 1000


def patch_one(args):
    sb, row_id, tw = args
    for attempt in range(3):
        try:
            sb.request(f"/rest/v1/pairs?id=eq.{row_id}", "PATCH", {"target_word": tw})
            return True
        except Exception:
            if attempt == 2:
                return False
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sb = Supabase()
    m = local_map()
    rows = sb.fetch_all()
    todo, ok, no_local = [], 0, 0
    for r in rows:
        tw = m.get((r.get("zh") or "").strip())
        if tw is None:
            no_local += 1
        elif (r.get("target_word") or "") == tw:
            ok += 1
        else:
            todo.append((sb, r["id"], tw))
    print(f"DB rows={len(rows)} already_ok={ok} to_update={len(todo)} no_local_match={no_local}")
    if not a.apply:
        print("DRY RUN — hech narsa yozilmadi. Haqiqiy yangilash: --apply bilan")
        return
    done = failed = 0
    with ThreadPoolExecutor(max_workers=8) as ex:
        for i, success in enumerate(ex.map(patch_one, todo), 1):
            done += bool(success); failed += not success
            if i % 1000 == 0:
                print(f"  {i}/{len(todo)} updated={done} failed={failed}", flush=True)
    print(f"SUMMARY updated={done} failed={failed} already_ok={ok} no_local={no_local}")


if __name__ == "__main__":
    main()
