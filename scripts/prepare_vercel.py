"""Prepare a deployable copy of the site + production API for Vercel.

Modes:
  (default)        Flat layout in vercel-deploy/: site files at the root,
                   plus api/ (serverless functions), lib/, package.json and
                   a generated vercel.json (security headers, cache rules).
                   Deploy:
                     cd vercel-deploy
                     vercel deploy --prod --yes --project ozbek-xitoy-korpusi
  --root-mode      Repo-root deployment (vercel.json at the root rewrites
                   / -> /site/index.html): only regenerates site/data.json
                   and site/config.js for the Vercel build.

Supabase config comes from SUPABASE_URL / SUPABASE_ANON_KEY env vars and is
written to site/config.js. The ANON key is public by design (RLS protects
the data); the service_role key is NEVER written by this script.

Use --strict for production builds: if the Supabase env vars are missing or
invalid the script exits with code 2 instead of silently shipping a
demo-mode site where login only works in one browser. Non-strict mode
prints a loud warning (local/demo deploys only).

Audio (155 MB) is not copied; the player falls back to the public GitHub
raw files (see site/app.js).
"""
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site  # noqa: E402
import build_hsk_lessons  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "vercel-deploy"
# admin.html/admin.js (token form) are LOCAL-server-only recovery tools and are
# deliberately not shipped to production — the in-app admin view is the panel.
SITE_FILES = ("index.html", "style.css", "app.js",
              "data.json", "config.js", "hsk_words.json", "hsk_lessons.json", "supabase.min.js", "robots.txt",
              "google6a2723a0782190db.html",
              "word.html", "word.js", "word_index.json", "char_index.json", "corpus_stats.json", "worksheet.html", "worksheet.js", "page-theme.js", "page-nav.js", "page-guard.js", "grammar.json")
API_DIRS = ("api", "lib")

SECURITY_HEADERS = [
    {"key": "X-Content-Type-Options", "value": "nosniff"},
    {"key": "X-Frame-Options", "value": "DENY"},
    {"key": "Referrer-Policy", "value": "no-referrer"},
    {"key": "Permissions-Policy", "value": "geolocation=(), microphone=(), camera=()"},
    {"key": "Content-Security-Policy", "value": (
        "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; "
        "media-src 'self' https://raw.githubusercontent.com blob:; "
        "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cdn.jsdelivr.net; "
        "font-src 'self' data: https://fonts.gstatic.com")},
]


def supabase_env(strict):
    url = os.environ.get("SUPABASE_URL", "").strip().rstrip("/")
    key = os.environ.get("SUPABASE_ANON_KEY", "").strip()
    ok = url.startswith("https://") and len(key) >= 20
    if not ok:
        msg = ("SUPABASE_URL / SUPABASE_ANON_KEY yo‘q yoki noto‘g‘ri — "
               "production build demo rejimda chiqib ketmasligi uchun to‘xtatildi. "
               ".env.example va docs/DEPLOYMENT.md ga qarang.")
        if strict:
            print(f"ERROR: {msg}", file=sys.stderr)
            raise SystemExit(2)
        print(f"WARNING: {msg} (lokal demo uchun davom etilmoqda)", file=sys.stderr)
        return "", ""
    return url, key


def write_config(url, key):
    (ROOT / "site" / "config.js").write_text(
        f"window.SUPABASE_URL = {json.dumps(url)};\n"
        f"window.SUPABASE_ANON_KEY = {json.dumps(key)};\n",
        encoding="utf-8")


def write_hsk_words():
    words, seen = {}, set()
    for line in (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        r = json.loads(line)
        if r["word"] not in seen:
            seen.add(r["word"])
            words[r["word"]] = r["hsk_level"]
    (ROOT / "site" / "hsk_words.json").write_text(
        json.dumps(list(words), ensure_ascii=False), encoding="utf-8")
    # Server-side copy used by lib/segment.js (word -> level map).
    (ROOT / "lib" / "hsk_words.json").write_text(
        json.dumps(words, ensure_ascii=False), encoding="utf-8")


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    strict = "--strict" in argv
    root_mode = "--root-mode" in argv

    url, key = supabase_env(strict)  # checked FIRST: strict failures write nothing

    build_site.write_data()
    write_hsk_words()
    build_hsk_lessons.build()
    write_config(url, key)

    if root_mode:
        print("root-mode: site/config.js + site/data.json tayyor "
              f"({'Supabase ulangan' if url else 'DEMO rejim'})")
        return 0

    if DEST.exists():
        shutil.rmtree(DEST)
    DEST.mkdir()
    missing = []
    for name in SITE_FILES:
        src = ROOT / "site" / name
        if src.exists():
            shutil.copy2(src, DEST / name)
        else:
            missing.append(name)
    for d in API_DIRS:
        shutil.copytree(ROOT / d, DEST / d, ignore=shutil.ignore_patterns("__pycache__"))
    shutil.copy2(ROOT / "package.json", DEST / "package.json")
    (DEST / "vercel.json").write_text(json.dumps({
        "rewrites": [
            {"source": "/api/:seg/:rest+", "destination": "/api/:seg?route=:seg/:rest+"},
            {"source": "/admin", "destination": "/index.html?view=admin"},
            {"source": "/soz/:word", "destination": "/api/word?word=:word"},
            {"source": "/sitemap.xml", "destination": "/api/sitemap"},
        ],
        "headers": [
            {"source": "/(.*)", "headers": SECURITY_HEADERS},
            {"source": "/data.json", "headers": [
                {"key": "Cache-Control",
                 "value": "public, max-age=300, stale-while-revalidate=60"}]},
            *[{"source": f"/{name}", "headers": [
                {"key": "Cache-Control",
                 "value": "public, max-age=300, stale-while-revalidate=86400"}]}
              for name in ("app.js", "style.css", "supabase.min.js", "config.js")],
        ],
        "functions": {"api/**/*.js": {"maxDuration": 10}},
    }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    total = sum(p.stat().st_size for p in DEST.rglob("*") if p.is_file())
    mode = "SUPABASE ulangan" if url else "DEMO REJIM (Supabase env yo‘q!)"
    if missing:
        print(f"WARNING: topilmagan site fayllari (deploydan oldin tekshiring): {missing}",
              file=sys.stderr)
    print(f"vercel-deploy/ ready: {total / 1024 / 1024:.1f} MB, mode={mode}, "
          f"api functions included (audio excluded)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
