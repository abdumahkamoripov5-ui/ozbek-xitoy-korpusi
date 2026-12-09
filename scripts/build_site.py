"""Build site/data.json from data/corpus.jsonl (+ data/additions.jsonl if present).

MVP data model per record:
  {"id": int, "uid": str, "text_x": zh, "text_y": uz, "pinyin": str,
   "audio": str|None, "hsk_level": int|None, "target_word": str,
   "genre": domain, "source": str, "year": None, "license": str,
   "checked": bool}
X = Chinese (Simplified), Y = Uzbek.
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIELDS = ["id", "uid", "text_x", "text_y", "pinyin", "audio", "hsk_level",
          "target_word", "genre", "source", "year", "license", "checked"]

CORPUS_LICENSE = "AI sintetik matn (so‘zlar ro‘yxati: HSK University, CC BY 4.0)"
USER_LICENSE = "Foydalanuvchi qo‘shgan yozuv"


def _read(path):
    if not path.exists():
        return []
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip()]


def _transform(r, num_id, uid, origin):
    if origin == "user":
        source = r.get("source_text") or "Foydalanuvchi qo‘shdi"
        license_ = USER_LICENSE
    else:
        source = "AI sintetik (HSK 3.0 so‘zlari asosida)"
        license_ = CORPUS_LICENSE
    return {
        "id": num_id,
        "uid": uid,
        "text_x": r.get("zh_hans", ""),
        "text_y": r.get("uz", ""),
        "pinyin": r.get("pinyin", ""),
        "audio": r.get("audio"),
        "hsk_level": r.get("hsk_level"),
        "target_word": r.get("target_word", ""),
        "genre": r.get("domain", ""),
        "source": source,
        "year": None,
        "license": license_,
        "checked": r.get("status") == "verified",
    }


def load_site_records():
    out = []
    for r in _read(ROOT / "data" / "corpus.jsonl"):
        out.append(_transform(r, len(out) + 1, r.get("id", ""), "corpus"))
    for i, r in enumerate(_read(ROOT / "data" / "additions.jsonl"), 1):
        out.append(_transform(r, len(out) + 1, f"user-{i:06d}", "user"))
    return out


def write_data():
    records = load_site_records()
    site = ROOT / "site"
    site.mkdir(exist_ok=True)
    (site / "data.json").write_text(
        json.dumps(records, ensure_ascii=False), encoding="utf-8")
    print(f"site/data.json records={len(records)}")
    return records


if __name__ == "__main__":
    write_data()
