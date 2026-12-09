"""Validate fragment files (data/fragments/*.jsonl) and build the master corpus.

Fragment line format:
  {"target_word_id": "...", "target_word": "...", "zh": "...", "uz": "...", "domain": "..."}

Pinyin is computed from zh (pypinyin), NOT taken from the fragment.
Output: data/corpus.jsonl  (status=draft_ai until a human checks it)
"""
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from pypinyin import Style, lazy_pinyin  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DOMAINS = {
    "kundalik", "oila_shaxsiy", "talim", "ish_kasb", "biznes_savdo",
    "qurilish_texnika", "sogliq", "sayohat_transport", "qishloq_xojaligi",
    "madaniyat_jamiyat", "ovqat_uy", "tabiat_obhavo",
}

words = [json.loads(l) for l in
         (ROOT / "data" / "hsk30-words-1-3.jsonl").read_text(encoding="utf-8").splitlines()]
by_id = {w["word_id"]: w for w in words}
lowest_level = {}
for w in words:  # rows are in band order, first occurrence = lowest level
    lowest_level.setdefault(w["word"], w["hsk_level"])

errors, records, seen_zh = [], [], set()
frag_dir = ROOT / "data" / "fragments"
for frag in sorted(frag_dir.glob("*.jsonl")):
    for ln, line in enumerate(frag.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        where = f"{frag.name}:{ln}"
        try:
            r = json.loads(line)
        except json.JSONDecodeError as e:
            errors.append(f"{where}: JSON xato — {e}")
            continue
        zh, uz = (r.get("zh") or "").strip(), (r.get("uz") or "").strip()
        tw, twid, dom = r.get("target_word"), r.get("target_word_id"), r.get("domain")
        if not zh or not uz:
            errors.append(f"{where}: zh yoki uz bo‘sh")
            continue
        if twid not in by_id:
            errors.append(f"{where}: target_word_id topilmadi: {twid!r}")
            continue
        if by_id[twid]["word"] != tw:
            errors.append(f"{where}: target_word {tw!r} != ro‘yxatdagi {by_id[twid]['word']!r}")
            continue
        if tw not in zh:
            errors.append(f"{where}: zh tarkibida target so‘z {tw!r} yo‘q: {zh}")
            continue
        if dom not in DOMAINS:
            errors.append(f"{where}: noma’lum domain: {dom!r}")
            continue
        key = zh.replace(" ", "")
        if key in seen_zh:
            errors.append(f"{where}: takror zh: {zh}")
            continue
        seen_zh.add(key)
        records.append({
            "id": f"uzhz-{len(records) + 1:06d}",
            "zh_hans": zh,
            # Tone-mark pinyin, syllables only (drop punctuation tokens).
            "pinyin": " ".join(
                s for s in lazy_pinyin(zh, style=Style.TONE)
                if any("a" <= c <= "z" or "A" <= c <= "Z" for c in s)
            ),
            "uz": uz,
            "domain": dom,
            "hsk_level": lowest_level[tw],
            "target_word": tw,
            "target_word_id": twid,
            "direction": "both",
            "audio": None,
            "source": "ai_synthetic",
            "status": "draft_ai",
        })

# Restore audio paths for ids that already have a file.
for rec in records:
    p = ROOT / "audio" / f"{rec['id']}.mp3"
    if p.exists() and p.stat().st_size > 0:
        rec["audio"] = f"audio/{rec['id']}.mp3"

out = ROOT / "data" / "corpus.jsonl"
out.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n",
               encoding="utf-8")

print(f"records={len(records)} errors={len(errors)}")
for e in errors[:30]:
    print("ERROR", e)
if errors:
    sys.exit(1)
