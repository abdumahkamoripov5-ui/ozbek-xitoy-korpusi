"""Prepare a flat, deployable copy of the site in vercel-deploy/ for Vercel.

- Regenerates site/data.json (build_site) and site/hsk_words.json (word list
  used by the browser-side segmenter).
- Writes site/config.js from SUPABASE_URL / SUPABASE_ANON_KEY env vars
  (empty = demo mode: corpus search open, auth not connected).
- Copies site files to vercel-deploy/. Audio (155 MB) is NOT copied:
  on Vercel the player falls back to the public GitHub repo raw files.
Then deploy with:
  vercel deploy --prod --yes --project ozbek-xitoy-korpusi --create-if-missing
(--create-if-missing is only needed the first time; omit it afterwards.)
"""
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "vercel-deploy"
FILES = ("index.html", "style.css", "app.js", "data.json", "config.js", "hsk_words.json")

build_site.write_data()

# HSK word list for browser-side segmentation (whole-word search)
words, seen = [], set()
for line in (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines():
    w = json.loads(line)["word"]
    if w not in seen:
        seen.add(w)
        words.append(w)
(ROOT / "site" / "hsk_words.json").write_text(
    json.dumps(words, ensure_ascii=False), encoding="utf-8")

# Supabase config (public anon key; RLS protects the data)
url = os.environ.get("SUPABASE_URL", "").strip()
key = os.environ.get("SUPABASE_ANON_KEY", "").strip()
(ROOT / "site" / "config.js").write_text(
    f"window.SUPABASE_URL = {json.dumps(url)};\n"
    f"window.SUPABASE_ANON_KEY = {json.dumps(key)};\n",
    encoding="utf-8")

DEST.mkdir(exist_ok=True)
for name in FILES:
    shutil.copy2(ROOT / "site" / name, DEST / name)

(DEST / "vercel.json").write_text(json.dumps({
    "headers": [{
        "source": "/data.json",
        "headers": [{"key": "Cache-Control",
                     "value": "public, max-age=300, stale-while-revalidate=60"}],
    }],
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

total = sum((DEST / n).stat().st_size for n in FILES)
mode = "SUPABASE ulangan" if (url and key) else "demo rejim (Supabase env yo'q)"
print(f"vercel-deploy/ ready: {total / 1024 / 1024:.1f} MB, mode={mode} (audio excluded)")
