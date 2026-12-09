"""Static site server + tiny API for adding pairs (MVP stage).

Run from the project root:  python scripts/server.py [port]
Serves the project root (so /site/ and /audio/ work) and:
  POST /api/pairs  {"text_x": zh, "text_y": uz, "source": "...", "genre": "talim"}
                   -> appends to data/additions.jsonl, rebuilds site/data.json
  GET  /api/health -> {"ok": true, "records": N}
"""
import json
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site  # noqa: E402
from pypinyin import Style, lazy_pinyin  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DOMAINS = {
    "kundalik", "oila_shaxsiy", "talim", "ish_kasb", "biznes_savdo",
    "qurilish_texnika", "sogliq", "sayohat_transport", "qishloq_xojaligi",
    "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
}


def make_pinyin(zh):
    return " ".join(
        s for s in lazy_pinyin(zh, style=Style.TONE)
        if any("a" <= c <= "z" or "A" <= c <= "Z" for c in s))


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep the console clean
        pass

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/api/health":
            self._json(200, {"ok": True, "records": len(build_site.load_site_records())})
            return
        super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/pairs":
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        except Exception:
            self._json(400, {"ok": False, "error": "JSON o‘qib bo‘lmadi"})
            return

        zh = (data.get("text_x") or data.get("zh_hans") or "").strip()
        uz = (data.get("text_y") or data.get("uz") or "").strip()
        source = (data.get("source") or "").strip()
        genre = (data.get("genre") or "kundalik").strip()
        if not zh or not uz or not source:
            self._json(400, {"ok": False, "error": "text_x, text_y va source majburiy"})
            return
        if genre not in DOMAINS:
            genre = "kundalik"

        rec = {
            "zh_hans": zh, "uz": uz, "pinyin": make_pinyin(zh),
            "domain": genre, "source_text": source,
            "hsk_level": None, "target_word": "", "audio": None,
            "status": "draft_ai",
        }
        additions = ROOT / "data" / "additions.jsonl"
        additions.parent.mkdir(exist_ok=True)
        with additions.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")

        records = build_site.write_data()
        self._json(201, {"ok": True, "record": records[-1]})


def main(port=8000):
    handler = partial(Handler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Serving http://localhost:{port}/site/  (Ctrl+C to stop)", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8000)
