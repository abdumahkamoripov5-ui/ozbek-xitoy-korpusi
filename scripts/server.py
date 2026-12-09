"""Static site server + contribution moderation (pending -> admin approve).

Run from the project root:  python scripts/server.py [port]
Serves the project root (so /site/ and /audio/ work) and:
  POST /api/pairs            user submission -> data/pending.jsonl (NOT in corpus yet)
  GET  /api/health           {"ok": true, "records": N}  (approved corpus size)
  GET  /api/admin/pending    header X-Admin-Token -> pending list
  POST /api/admin/approve    {"pending_id": "..."} -> additions.jsonl + rebuild site data
  POST /api/admin/reject     {"pending_id": "..."} -> data/rejected.jsonl (audit)
Admin token: env CORPUS_ADMIN_TOKEN, else data/.admin_token (auto-generated, gitignored).
Admin UI: http://localhost:<port>/site/admin.html  (local server only)
"""
import json
import secrets
import sys
import uuid
from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_site  # noqa: E402
from segment import segment, sentence_hsk  # noqa: E402
from pypinyin import Style, lazy_pinyin  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
PENDING = DATA / "pending.jsonl"
REJECTED = DATA / "rejected.jsonl"
ADDITIONS = DATA / "additions.jsonl"
TOKEN_FILE = DATA / ".admin_token"
DOMAINS = {
    "kundalik", "oila_shaxsiy", "talim", "ish_kasb", "biznes_savdo",
    "qurilish_texnika", "sogliq", "sayohat_transport", "qishloq_xojaligi",
    "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
}
_token = None


def admin_token():
    global _token
    if _token:
        return _token
    import os
    env = os.environ.get("CORPUS_ADMIN_TOKEN")
    if env:
        _token = env
        return _token
    if TOKEN_FILE.exists():
        _token = TOKEN_FILE.read_text(encoding="utf-8").strip()
    else:
        DATA.mkdir(exist_ok=True)
        _token = secrets.token_urlsafe(24)
        TOKEN_FILE.write_text(_token + "\n", encoding="utf-8")
    return _token


def read_jsonl(path):
    if not path.exists():
        return []
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def write_jsonl(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in records),
                   encoding="utf-8")
    tmp.replace(path)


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

    def _authed(self):
        given = self.headers.get("X-Admin-Token", "")
        return secrets.compare_digest(given, admin_token())

    def _body(self):
        length = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(length).decode("utf-8") or "{}")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/health":
            self._json(200, {"ok": True, "records": len(build_site.load_site_records())})
            return
        if path == "/api/admin/pending":
            if not self._authed():
                self._json(401, {"ok": False, "error": "Admin token xato"})
                return
            self._json(200, {"ok": True, "pending": read_jsonl(PENDING)})
            return
        super().do_GET()

    def _move_pending(self, pid, dest_path, dest_rec, extra):
        pending = read_jsonl(PENDING)
        for i, r in enumerate(pending):
            if r.get("pending_id") == pid:
                rec = dest_rec(r)
                rec.update(extra)
                dest = read_jsonl(dest_path)
                dest.append(rec)
                write_jsonl(dest_path, dest)
                write_jsonl(PENDING, pending[:i] + pending[i + 1:])
                return rec
        return None

    def do_POST(self):
        path = self.path.split("?")[0]
        try:
            data = self._body()
        except Exception:
            self._json(400, {"ok": False, "error": "JSON o‘qib bo‘lmadi"})
            return

        if path == "/api/pairs":
            zh = (data.get("text_x") or data.get("zh_hans") or "").strip()
            uz = (data.get("text_y") or data.get("uz") or "").strip()
            source = (data.get("source") or "").strip()
            genre = (data.get("genre") or "kundalik").strip()
            if not zh or not uz or not source:
                self._json(400, {"ok": False, "error": "text_x, text_y va source majburiy"})
                return
            if genre not in DOMAINS:
                genre = "kundalik"
            import re
            if not re.search(r"[\u4e00-\u9fff]", zh):
                self._json(400, {"ok": False, "error": "Xitoycha gapda iyeroglif topilmadi"})
                return

            def norm(s):
                return re.sub(r"[\s，。？！、；：,.?!;:]", "", s or "")

            corpus = read_jsonl(DATA / "corpus.jsonl")
            if norm(zh) in ({norm(r.get("zh_hans", "")) for r in corpus}
                            | {norm(r.get("zh_hans", "")) for r in read_jsonl(PENDING)}):
                self._json(409, {"ok": False, "error": "Bunday gap korpusda yoki navbatda allaqachon bor"})
                return
            rec = {
                "pending_id": uuid.uuid4().hex[:12],
                "submitted_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "zh_hans": zh, "uz": uz, "pinyin": make_pinyin(zh),
                "zh_seg": segment(zh), "hsk": sentence_hsk(zh),
                "domain": genre, "source_text": source,
                "hsk_level": None, "target_word": "", "audio": None,
                "status": "pending",
            }
            pending = read_jsonl(PENDING)
            pending.append(rec)
            write_jsonl(PENDING, pending)
            self._json(202, {"ok": True, "status": "pending", "pending_id": rec["pending_id"]})
            return

        if path in ("/api/admin/approve", "/api/admin/reject"):
            if not self._authed():
                self._json(401, {"ok": False, "error": "Admin token xato"})
                return
            pid = (data.get("pending_id") or "").strip()
            now = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if path == "/api/admin/approve":
                rec = self._move_pending(pid, ADDITIONS, lambda r: {
                    "zh_hans": r["zh_hans"], "uz": r["uz"], "pinyin": r["pinyin"],
                    "zh_seg": r.get("zh_seg", ""), "hsk": r.get("hsk"),
                    "domain": r["domain"], "source_text": r["source_text"],
                    "hsk_level": None, "target_word": "", "audio": None,
                    "status": "draft_ai",
                }, {"reviewed_at": now})
                if rec is None:
                    self._json(404, {"ok": False, "error": "pending_id topilmadi"})
                    return
                records = build_site.write_data()
                self._json(200, {"ok": True, "status": "approved", "record": records[-1]})
            else:
                reason = (data.get("reject_reason") or "").strip()
                if not reason:
                    self._json(400, {"ok": False, "error": "Rad etish sababi majburiy"})
                    return
                rec = self._move_pending(pid, REJECTED, lambda r: dict(r),
                                         {"rejected_at": now, "reject_reason": reason,
                                          "reviewed_at": now})
                if rec is None:
                    self._json(404, {"ok": False, "error": "pending_id topilmadi"})
                    return
                self._json(200, {"ok": True, "status": "rejected"})
            return

        self._json(404, {"ok": False, "error": "not found"})


def main(port=8000):
    token = admin_token()
    print(f"Admin token (data/.admin_token): {token}", flush=True)
    handler = partial(Handler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Serving http://localhost:{port}/site/  (Ctrl+C to stop)", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8000)
