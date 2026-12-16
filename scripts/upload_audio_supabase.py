"""Upload audio/*.mp3 to a PUBLIC Supabase Storage bucket (free tier).

Reads SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local (never printed).
Creates the bucket if missing, then uploads every mp3 with upsert, so re-running
is safe. Public URL pattern:
  <SUPABASE_URL>/storage/v1/object/public/<bucket>/<file>.mp3

Run once from your own terminal:  python scripts/upload_audio_supabase.py
"""
import json
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUCKET = "audio"
WORKERS = 4


def read_env(path):
    env = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
    return env


def request(method, url, key, data=None, headers=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}"}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.status, r.read()


def ensure_bucket(base, key):
    try:
        request("POST", f"{base}/storage/v1/bucket", key,
                data=json.dumps({"id": BUCKET, "name": BUCKET, "public": True}).encode(),
                headers={"Content-Type": "application/json"})
        print(f"bucket '{BUCKET}' created (public)")
    except urllib.error.HTTPError as e:
        if e.code in (400, 409):
            print(f"bucket '{BUCKET}' already exists")
        else:
            raise


def upload(base, key, path):
    """Upload one file. Retries network errors (timeouts, TLS handshake) so one
    flaky connection cannot stop the whole run; a 4xx answer is not retried."""
    url = f"{base}/storage/v1/object/{BUCKET}/{path.name}"
    last = ""
    for attempt in range(1, 6):
        try:
            request("POST", url, key, data=path.read_bytes(),
                    headers={"Content-Type": "audio/mpeg", "x-upsert": "true",
                             "Cache-Control": "public, max-age=31536000"})
            return True, path.name
        except urllib.error.HTTPError as e:
            if 500 <= e.code < 600 or e.code == 429:
                last = f"HTTP {e.code}"
            else:
                return False, f"{path.name}: HTTP {e.code}"
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = str(getattr(e, "reason", e))
        time.sleep(2 * attempt)
    return False, f"{path.name}: {last}"


def main():
    env = read_env(ROOT / ".env.local")
    base = env.get("SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base or not key:
        sys.exit("SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY missing in .env.local")

    ensure_bucket(base, key)
    files = sorted((ROOT / "audio").glob("*.mp3"))
    print(f"uploading {len(files)} files...")
    ok, failed = 0, []
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for good, info in pool.map(lambda p: upload(base, key, p), files):
            if good:
                ok += 1
            else:
                failed.append(info)
    print(f"done ok={ok} failed={len(failed)}")
    for f in failed[:20]:
        print("  ", f)
    print(f"public base: {base}/storage/v1/object/public/{BUCKET}/")


if __name__ == "__main__":
    main()
