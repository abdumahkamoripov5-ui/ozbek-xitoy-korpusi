"""Prepare a flat, deployable copy of the site in vercel-deploy/ for Vercel.

Copies site/index.html, style.css, app.js and the freshly built data.json
to the staging root. Audio files (155 MB) are NOT copied: on Vercel the
player falls back to the public GitHub repo's raw files (app.js).
Then deploy with:  vercel deploy --prod --yes --project ozbek-xitoy-korpusi --create-if-missing
(--create-if-missing is only needed the first time; omit it afterwards.)
(run inside the vercel-deploy/ folder).
"""
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "vercel-deploy"

build_site.write_data()
DEST.mkdir(exist_ok=True)
for name in ("index.html", "style.css", "app.js", "data.json"):
    shutil.copy2(ROOT / "site" / name, DEST / name)

(DEST / "vercel.json").write_text(json.dumps({
    "headers": [{
        "source": "/data.json",
        "headers": [{"key": "Cache-Control",
                     "value": "public, max-age=300, stale-while-revalidate=60"}],
    }],
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

total = sum((DEST / n).stat().st_size for n in ("index.html", "style.css", "app.js", "data.json"))
print(f"vercel-deploy/ ready: 4 files, {total / 1024 / 1024:.1f} MB (audio excluded)")
