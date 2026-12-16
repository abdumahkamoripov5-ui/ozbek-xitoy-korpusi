"""Push local Uzbek-text fixes to the existing Supabase `pairs` rows.

scripts/import_to_supabase.py only INSERTS missing rows, so corrections made
to data/corpus.jsonl (apostrophe normalization, rewritten duplicate
translations) never reach rows that already exist in production. This script
updates only the `uz` column of approved rows whose text differs.

Usage (from repo root, with SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set):
    python scripts/sync_uz_fixes.py            # dry run: counts only, writes nothing
    python scripts/sync_uz_fixes.py --apply    # backup, then PATCH changed rows

--apply first saves the current approved (zh_norm, uz) pairs to
backups/uz-before-<timestamp>.json so the change can be reverted.
"""
import argparse
import json
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_to_supabase import Supabase, load_local_records, build_row, normalize_zh  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent


def remote_approved_uz(client):
    """Return {zh_norm: uz} for approved rows."""
    out, offset = {}, 0
    while True:
        status, data = client.request(
            f"/rest/v1/pairs?select=zh_norm,uz,status&status=eq.approved&order=id&limit=1000&offset={offset}")
        if status != 200 or not isinstance(data, list):
            raise SystemExit(f"Eksport xatosi: HTTP {status} {data}")
        for r in data:
            if r.get("zh_norm"):
                out[r["zh_norm"]] = r.get("uz") or ""
        if len(data) < 1000:
            return out
        offset += 1000


def local_uz():
    """Return {zh_norm: uz} from the corpus file (same normalization as import)."""
    out = {}
    for rec, origin in load_local_records():
        row = build_row(rec, origin)
        out.setdefault(row["zh_norm"], row["uz"])
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    args = ap.parse_args(argv)

    client = Supabase()
    remote = remote_approved_uz(client)
    local = local_uz()
    changes = {k: (remote[k], v) for k, v in local.items() if k in remote and remote[k] != v}
    missing = [k for k in local if k not in remote]
    print(f"remote approved={len(remote)} local={len(local)} "
          f"to-update={len(changes)} not-in-db={len(missing)}")
    for k, (old, new) in list(changes.items())[:5]:
        print(f"  {old!r} -> {new!r}")
    if not args.apply:
        print("DRY RUN — hech narsa yozilmadi. Haqiqiy yangilash: --apply bilan")
        return 0
    if not changes:
        print("Yangilanadigan narsa yo‘q.")
        return 0

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    backup = ROOT / "backups" / f"uz-before-{stamp}.json"
    backup.parent.mkdir(exist_ok=True)
    backup.write_text(json.dumps({k: old for k, (old, _) in changes.items()},
                                 ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"backup: {backup}")

    failed = 0
    for zh_norm, (_, new) in changes.items():
        key = urllib.parse.quote(zh_norm, safe="")  # Chinese text must be percent-encoded
        status, data = None, None
        for attempt in range(1, 4):  # network resets happen; retry before giving up
            try:
                status, data = client.request(
                    f"/rest/v1/pairs?zh_norm=eq.{key}&status=eq.approved",
                    method="PATCH", body={"uz": new}, prefer="return=minimal")
                break
            except OSError as e:  # URLError, ConnectionResetError, timeouts
                data = str(e)
                time.sleep(2 * attempt)
        if status not in (200, 204):
            failed += 1
            print(f"  xato {status}: {zh_norm[:40]} {data}")
    print(f"yangilandi: {len(changes) - failed} / {len(changes)}, xatolar: {failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
