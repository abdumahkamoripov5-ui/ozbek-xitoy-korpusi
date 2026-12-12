"""LOCAL DEVELOPMENT ONLY — static server + local auth + moderation.

Production uses the Vercel serverless API in api/ + Supabase (docs/API.md,
docs/DEPLOYMENT.md). This script persists to local JSON files, which do not
work on Vercel/serverless; never deploy it as the production backend.

Static site server + local auth + contribution moderation.

Run from the project root:  python scripts/server.py [port]
Serves the project root (so /site/ and /audio/ work) and:
  POST /api/auth/register | login | logout | password | profile
  GET  /api/auth/me
  POST /api/pairs            logged-in user submission -> data/pending.jsonl
  GET  /api/my/contributions logged-in user's submissions (all statuses)
  GET  /api/admin/pending    admin token OR admin session -> pending list
  POST /api/admin/approve | reject | promote   (reject requires a reason)
Users: data/users.json (pbkdf2 hashes, gitignored). Sessions: data/sessions.json
(hashed cookie tokens, gitignored). First registered local user becomes admin.
Admin token: env CORPUS_ADMIN_TOKEN, else data/.admin_token (auto-generated).
Admin UI: http://localhost:<port>/admin  (pretty link -> in-app panel; the
token page at /site/admin.html remains as a local recovery tool)
"""
import base64
import hashlib
import json
import os
import re
import secrets
import sys
import time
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
USERS = DATA / "users.json"
SESSIONS = DATA / "sessions.json"
TOKEN_FILE = DATA / ".admin_token"
PRIVATE_DATA_FILES = {"users.json", "sessions.json", ".admin_token", "pending.jsonl", "rejected.jsonl", "additions.jsonl"}
MAX_REQUEST_BYTES = 64 * 1024
AUTH_ATTEMPTS = {}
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


def read_json(path, default):
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)


def make_pinyin(zh):
    return " ".join(
        s for s in lazy_pinyin(zh, style=Style.TONE)
        if any("a" <= c <= "z" or "A" <= c <= "Z" for c in s))


# ----------------------------- auth helpers -----------------------------
def hash_password(pw):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, 600_000)
    return "pbkdf2_sha256$600000${}${}".format(
        base64.b64encode(salt).decode(), base64.b64encode(digest).decode())


def verify_password(pw, stored):
    try:
        algo, iters, salt_b64, hash_b64 = stored.split("$")
        digest = hashlib.pbkdf2_hmac("sha256", pw.encode(),
                                     base64.b64decode(salt_b64), int(iters))
        return secrets.compare_digest(base64.b64encode(digest).decode(), hash_b64)
    except Exception:
        return False


def public_user(u):
    return {k: u.get(k) for k in ("id", "name", "email", "occupation", "role", "created_at")}


def find_user_by_email(email):
    email = (email or "").strip().lower()
    for u in read_json(USERS, []):
        if u.get("email", "").lower() == email:
            return u
    return None


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):  # keep the console clean
        pass

    def _json(self, code, obj, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def translate_path(self, path):
        # Static serving is limited to the public site/ and audio/ trees.
        # Everything else (env files, data/, scripts/, backups/, dotfiles)
        # is never exposed — a denylist here previously leaked /.env.local.
        resolved = Path(super().translate_path(path)).resolve()
        try:
            relative = resolved.relative_to(ROOT.resolve())
        except ValueError:
            return str(ROOT / "__not_found__")
        if not relative.parts:
            return str(ROOT / "site" / "index.html")
        if any(part.startswith(".") for part in relative.parts):
            return str(ROOT / "__not_found__")
        if relative.parts[0] not in ("site", "audio"):
            return str(ROOT / "__not_found__")
        return str(resolved)

    def _same_origin(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True  # CLI/local scripts may not send Origin.
        from urllib.parse import urlsplit
        parsed = urlsplit(origin)
        return bool(parsed.netloc and parsed.netloc.lower() == self.headers.get("Host", "").lower()
                    and parsed.scheme in ("http", "https"))

    def _body(self):
        length = int(self.headers.get("Content-Length", 0))
        if length < 0 or length > MAX_REQUEST_BYTES:
            raise ValueError("So‘rov hajmi juda katta")
        if self.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
            raise ValueError("Content-Type application/json bo‘lishi kerak")
        raw = self.rfile.read(length).decode("utf-8") if length else "{}"
        value = json.loads(raw)
        if not isinstance(value, dict):
            raise ValueError("JSON obyekt bo‘lishi kerak")
        return value

    def _rate_limited(self, key, limit=10, window=900):
        now = time.time()
        attempts = [t for t in AUTH_ATTEMPTS.get(key, []) if now - t < window]
        if len(attempts) >= limit:
            AUTH_ATTEMPTS[key] = attempts
            return True
        attempts.append(now)
        AUTH_ATTEMPTS[key] = attempts
        return False

    def _session_token(self):
        cookie = self.headers.get("Cookie", "")
        for part in cookie.split(";"):
            part = part.strip()
            if part.startswith("session="):
                return part[len("session="):]
        return ""

    def _current_user(self):
        tok = self._session_token()
        if not tok:
            return None
        sessions = read_json(SESSIONS, {})
        rec = sessions.get(hashlib.sha256(tok.encode()).hexdigest())
        if not rec or rec.get("expires_at", 0) < time.time():
            return None
        for u in read_json(USERS, []):
            if u.get("id") == rec.get("user_id"):
                return u
        return None

    def _session_cookie(self, user_id):
        tok = secrets.token_urlsafe(32)
        sessions = read_json(SESSIONS, {})
        sessions[hashlib.sha256(tok.encode()).hexdigest()] = {
            "user_id": user_id, "expires_at": int(time.time()) + 30 * 86400}
        write_json(SESSIONS, sessions)
        return f"session={tok}; Path=/; Max-Age={30 * 86400}; HttpOnly; SameSite=Lax"

    def _clear_cookie(self):
        tok = self._session_token()
        if tok:
            sessions = read_json(SESSIONS, {})
            sessions.pop(hashlib.sha256(tok.encode()).hexdigest(), None)
            write_json(SESSIONS, sessions)
        return "session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"

    def _authed_admin(self):
        given = self.headers.get("X-Admin-Token", "")
        if given and secrets.compare_digest(given, admin_token()):
            return True
        u = self._current_user()
        return bool(u and u.get("role") == "admin")

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/admin":
            # Pretty admin link (same URL as production): the in-app panel.
            self.send_response(302)
            self.send_header("Location", "/site/?view=admin")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        if path == "/api/health":
            self._json(200, {"ok": True, "records": len(build_site.load_site_records())})
            return
        if path == "/api/auth/me":
            u = self._current_user()
            if u:
                self._json(200, {"ok": True, "user": public_user(u)})
            else:
                self._json(401, {"ok": False, "error": "Kirmagansiz"})
            return
        if path == "/api/my/contributions":
            u = self._current_user()
            if not u:
                self._json(401, {"ok": False, "error": "Avval tizimga kiring"})
                return
            out = []
            for r in read_jsonl(PENDING):
                if r.get("submitted_by") == u["id"]:
                    out.append({"zh": r["zh_hans"], "uz": r["uz"], "pinyin": r.get("pinyin", ""),
                                "domain": r.get("domain", ""), "source": r.get("source_text", ""),
                                "status": "pending", "created_at": r.get("submitted_at")})
            for r in read_jsonl(ADDITIONS):
                if r.get("submitted_by") == u["id"]:
                    out.append({"zh": r["zh_hans"], "uz": r["uz"], "pinyin": r.get("pinyin", ""),
                                "domain": r.get("domain", ""), "source": r.get("source_text", ""),
                                "status": "approved", "created_at": r.get("submitted_at")})
            for r in read_jsonl(REJECTED):
                if r.get("submitted_by") == u["id"]:
                    out.append({"zh": r["zh_hans"], "uz": r["uz"], "pinyin": r.get("pinyin", ""),
                                "domain": r.get("domain", ""), "source": r.get("source_text", ""),
                                "status": "rejected", "reject_reason": r.get("reject_reason", ""),
                                "created_at": r.get("submitted_at")})
            self._json(200, {"ok": True, "contributions": out})
            return
        if path == "/api/admin/pending":
            if not self._authed_admin():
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
        if not self._same_origin():
            self._json(403, {"ok": False, "error": "Cross-origin so‘rov rad etildi"})
            return
        ip = self.client_address[0] if self.client_address else "?"
        if path in ("/api/auth/login", "/api/auth/register", "/api/auth/password"):
            key = f"{ip}:{path}"
            if self._rate_limited(key):
                self._json(429, {"ok": False, "error": "Juda ko‘p urinish. Birozdan keyin qayta urinib ko‘ring."})
                return
        elif path.startswith("/api/auth/"):
            if self._rate_limited(f"{ip}:auth-other:{path}", limit=30, window=60):
                self._json(429, {"ok": False, "error": "Juda ko‘p so‘rov. Birozdan keyin urinib ko‘ring."})
                return
        elif path == "/api/pairs":
            if self._rate_limited(f"{ip}:pairs", limit=30, window=60):
                self._json(429, {"ok": False, "error": "Juda ko‘p so‘rov. Birozdan keyin urinib ko‘ring."})
                return
                return
        try:
            data = self._body()
        except ValueError as e:
            msg = str(e)
            if "juda katta" in msg:
                self._json(413, {"ok": False, "error": "So‘rov hajmi juda katta"})
            elif msg.startswith(("Content-Type", "JSON obyekt")):
                self._json(400, {"ok": False, "error": msg})
            else:  # JSONDecodeError and friends
                self._json(400, {"ok": False, "error": "JSON o‘qib bo‘lmadi"})
            return
        except Exception:
            self._json(400, {"ok": False, "error": "JSON o‘qib bo‘lmadi"})
            return

        # ---------------- auth ----------------
        if path == "/api/auth/register":
            name = (data.get("name") or "").strip()
            email = (data.get("email") or "").strip().lower()
            pw = data.get("password") or ""
            occ = (data.get("occupation") or "").strip() or None
            if not name or not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
                self._json(400, {"ok": False, "error": "Ism va to‘g‘ri email yozing"})
                return
            if len(pw) < 8:
                self._json(400, {"ok": False, "error": "Parol kamida 8 belgi bo‘lsin"})
                return
            users = read_json(USERS, [])
            if any(u.get("email", "").lower() == email for u in users):
                self._json(400, {"ok": False, "error": "Bu email allaqachon ro‘yxatdan o‘tgan"})
                return
            user = {
                "id": uuid.uuid4().hex, "name": name, "email": email,
                "occupation": occ,
                "role": "admin" if not users else "user",  # first local user bootstraps admin
                "password_hash": hash_password(pw),
                "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            }
            users.append(user)
            write_json(USERS, users)
            self._json(201, {"ok": True, "user": public_user(user)},
                       cookie=self._session_cookie(user["id"]))
            return

        if path == "/api/auth/login":
            email = (data.get("email") or "").strip().lower()
            user = find_user_by_email(email)
            if not user or not verify_password(data.get("password") or "", user.get("password_hash", "")):
                self._json(401, {"ok": False, "error": "Email yoki parol noto‘g‘ri"})
                return
            self._json(200, {"ok": True, "user": public_user(user)},
                       cookie=self._session_cookie(user["id"]))
            return

        if path == "/api/auth/logout":
            self._json(200, {"ok": True}, cookie=self._clear_cookie())
            return

        if path == "/api/auth/profile":
            u = self._current_user()
            if not u:
                self._json(401, {"ok": False, "error": "Avval tizimga kiring"})
                return
            users = read_json(USERS, [])
            for rec in users:
                if rec.get("id") == u["id"]:
                    rec["name"] = (data.get("name") or rec.get("name", "")).strip() or rec.get("name", "")
                    if "occupation" in data:  # partial update must not wipe it
                        occ = (data.get("occupation") or "").strip()
                        rec["occupation"] = occ or None
                    u.update(rec)
            write_json(USERS, users)
            self._json(200, {"ok": True, "user": public_user(u)})
            return

        if path == "/api/auth/password":
            u = self._current_user()
            if not u:
                self._json(401, {"ok": False, "error": "Avval tizimga kiring"})
                return
            pw = data.get("password") or ""
            if len(pw) < 8:
                self._json(400, {"ok": False, "error": "Parol kamida 8 belgi bo‘lsin"})
                return
            users = read_json(USERS, [])
            for rec in users:
                if rec.get("id") == u["id"]:
                    rec["password_hash"] = hash_password(pw)
            write_json(USERS, users)
            # Revoke every active session for this account after a credential change.
            sessions = read_json(SESSIONS, {})
            sessions = {k: v for k, v in sessions.items() if v.get("user_id") != u["id"]}
            write_json(SESSIONS, sessions)
            self._json(200, {"ok": True}, cookie=self._clear_cookie())
            return

        if path == "/api/auth/reset-request":
            # Local server has no SMTP: be explicit instead of pretending to send mail.
            self._json(501, {"ok": False,
                             "error": "Lokal rejimda email yuborilmaydi. Parolni tiklash uchun admin (sayt egasi)ga murojaat qiling."})
            return

        # ---------------- contributions ----------------
        if path == "/api/pairs":
            user = self._current_user()
            if not user:
                self._json(401, {"ok": False, "error": "Avval tizimga kiring"})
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
            if not re.search(r"[一-鿿]", zh):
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
                "submitted_by": user["id"],
                "submitted_email": user.get("email", ""),
                "zh_hans": zh, "uz": uz,
                "pinyin": (data.get("pinyin") or "").strip() or make_pinyin(zh),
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

        # ---------------- admin ----------------
        if path in ("/api/admin/approve", "/api/admin/reject", "/api/admin/promote"):
            if not self._authed_admin():
                self._json(401, {"ok": False, "error": "Admin token xato"})
                return
            if path == "/api/admin/promote":
                email = (data.get("email") or "").strip().lower()
                users = read_json(USERS, [])
                for rec in users:
                    if rec.get("email", "").lower() == email:
                        rec["role"] = "admin"
                        write_json(USERS, users)
                        self._json(200, {"ok": True, "user": public_user(rec)})
                        return
                self._json(404, {"ok": False, "error": "Foydalanuvchi topilmadi"})
                return
            pid = (data.get("pending_id") or "").strip()
            now = datetime.now(timezone.utc).isoformat(timespec="seconds")
            if path == "/api/admin/approve":
                rec = self._move_pending(pid, ADDITIONS, lambda r: {
                    "zh_hans": r["zh_hans"], "uz": r["uz"], "pinyin": r["pinyin"],
                    "zh_seg": r.get("zh_seg", ""), "hsk": r.get("hsk"),
                    "submitted_by": r.get("submitted_by"), "submitted_email": r.get("submitted_email"),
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
    admin_token()  # Create the private token file if it does not exist; never print the secret.
    print("Admin token created/read from data/.admin_token (do not share it).", flush=True)
    handler = partial(Handler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    print(f"Serving http://localhost:{port}/site/  (Ctrl+C to stop)", flush=True)
    print(f"Admin panel: http://localhost:{port}/admin", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 8000)
