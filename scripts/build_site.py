"""Build site/data.json from data/corpus.jsonl (+ data/additions.jsonl if present).

Unified pair model (see supabase/schema.sql):
  {"id": int, "uid": str, "zh": str, "zh_seg": str, "pinyin": str, "uz": str,
   "hsk": int, "source": str, "license": str, "year": None,
   "status": "approved", "checked": bool, "audio": str|None, "target_word": str}
Imported corpus: approved but checked=false (not human-verified yet).
Admin-approved additions (local server workflow): checked=true.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from segment import segment, sentence_hsk  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
FIELDS = ["id", "uid", "zh", "zh_seg", "pinyin", "uz", "hsk", "source",
          "license", "year", "status", "checked", "audio", "target_word"]

CORPUS_LICENSE = "AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)"
USER_LICENSE = "Foydalanuvchi hissasi (CC BY 4.0)"


def _read(path):
    if not path.exists():
        return []
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def _transform(r, num_id, uid, origin):
    zh = r.get("zh_hans", "")
    if origin == "user":
        source = r.get("source_text") or "Foydalanuvchi qo‘shdi"
        license_, checked = USER_LICENSE, True
    else:
        # Corpus rows carry their own source/license (book sentences vs AI sentences).
        source = r.get("source") or "AI sintetik (HSK 3.0 so‘zlari asosida)"
        license_ = r.get("license") or CORPUS_LICENSE
        checked = bool(r.get("checked", False))
    return {
        "id": num_id,
        "uid": uid,
        "zh": zh,
        "zh_seg": r.get("zh_seg") or segment(zh),
        "pinyin": r.get("pinyin", ""),
        "uz": r.get("uz", ""),
        "hsk": r.get("hsk") or r.get("hsk_level") or sentence_hsk(zh),
        "source": source,
        "license": license_,
        "year": None,
        "status": "approved",
        "checked": checked,
        "audio": r.get("audio"),
        "target_word": r.get("target_word", ""),
    }


def load_site_records():
    out = []
    for r in _read(ROOT / "data" / "corpus.jsonl"):
        out.append(_transform(r, len(out) + 1, r.get("id", ""), "corpus"))
    for i, r in enumerate(_read(ROOT / "data" / "additions.jsonl"), 1):
        out.append(_transform(r, len(out) + 1, f"user-{i:06d}", "user"))
    return out


# Values that are identical on every corpus row are omitted from data.json to
# shrink the file the browser downloads on every visit. site/app.js restores
# them in loadData() (keep the two in sync: SITE_DEFAULTS there).
SITE_DEFAULTS = {
    "source": "AI sintetik (HSK 3.0 so‘zlari asosida)",
    "license": CORPUS_LICENSE,
    "status": "approved",
    "year": None,
}


def compact(records):
    out = []
    for r in records:
        c = {k: v for k, v in r.items() if not (k in SITE_DEFAULTS and v == SITE_DEFAULTS[k])}
        if re.match(r"(uzhz|book)-", str(r.get("uid", ""))) and r.get("audio") == f"audio/{r['uid']}.mp3":
            del c["audio"]
        out.append(c)
    return out


def write_data():
    records = load_site_records()
    site = ROOT / "site"
    site.mkdir(exist_ok=True)
    (site / "data.json").write_text(
        json.dumps(compact(records), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"site/data.json records={len(records)}")
    return records


if __name__ == "__main__":
    write_data()
