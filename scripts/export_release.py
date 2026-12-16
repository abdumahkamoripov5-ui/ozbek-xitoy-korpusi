"""Export a versioned, citable release of the corpus.

Writes releases/<version>/ with:
  corpus.jsonl  - full records (one JSON object per line)
  corpus.csv    - flat table for spreadsheets
  corpus.tmx    - Translation Memory eXchange (zh-CN -> uz-UZ)
  datasheet.md  - human-readable datasheet (provenance, license, counts)
  croissant.json - machine-readable dataset metadata (schema.org/Dataset)
  SHA256SUMS.txt - checksums of every file above

Run: python scripts/export_release.py --version 1.0.0
The source is data/corpus.jsonl. Re-running with the same version overwrites
that release folder, so bump the version for every published change.
"""
import argparse
import csv
import hashlib
import json
import re
from datetime import date
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "data" / "corpus.jsonl"
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
CSV_FIELDS = ["id", "zh_hans", "pinyin", "uz", "hsk_level", "target_word",
              "origin", "status", "checked", "source", "license", "audio"]


def load(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(rows, path):
    with path.open("w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")


def write_csv(rows, path):
    with path.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in CSV_FIELDS})


def write_tmx(rows, path, version):
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<tmx version="1.4">',
           f'  <header creationtool="export_release.py" creationtoolversion="{escape(version)}" '
           'segtype="sentence" o-tmf="none" adminlang="en" srclang="zh-CN" datatype="plaintext"/>',
           "  <body>"]
    for r in rows:
        zh, uz = (r.get("zh_hans") or "").strip(), (r.get("uz") or "").strip()
        if not zh or not uz:
            continue
        out.append(f'    <tu tuid="{escape(str(r["id"]))}">')
        out.append(f'      <tuv xml:lang="zh-CN"><seg>{escape(zh)}</seg></tuv>')
        out.append(f'      <tuv xml:lang="uz-UZ"><seg>{escape(uz)}</seg></tuv>')
        out.append("    </tu>")
    out += ["  </body>", "</tmx>"]
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


def counts(rows):
    by_origin, by_hsk = {}, {}
    for r in rows:
        by_origin[r.get("origin")] = by_origin.get(r.get("origin"), 0) + 1
        k = str(r.get("hsk_level"))
        by_hsk[k] = by_hsk.get(k, 0) + 1
    return by_origin, by_hsk


def write_datasheet(rows, path, version, today):
    by_origin, by_hsk = counts(rows)
    licenses = sorted({r.get("license") or "" for r in rows if r.get("license")})
    lines = [
        f"# O‘zbek-xitoy parallel korpusi — release {version}",
        "",
        f"Sana: {today}. Jami gap juftliklari: **{len(rows)}**.",
        "",
        "## Tarkib",
        "",
        "| Manba (origin) | Gaplar |",
        "|---|---|",
        *[f"| {k} | {v} |" for k, v in sorted(by_origin.items(), key=lambda x: str(x[0]))],
        "",
        "| HSK daraja | Gaplar |",
        "|---|---|",
        *[f"| {k} | {v} |" for k, v in sorted(by_hsk.items())],
        "",
        "## Maydonlar",
        "",
        "- `id`, `zh_hans` (xitoycha gap), `pinyin`, `uz` (o‘zbekcha tarjima)",
        "- `hsk_level`, `target_word` (maqsad so‘z), `origin` (`ai` yoki `book`)",
        "- `status`, `checked` (inson tomonidan tekshirilganmi), `source`, `license`, `audio` (mp3 yo‘li yoki null)",
        "",
        "## Sifat holati",
        "",
        "- `checked=false` yoki `checked` yo‘q yozuvlar tarjimasi AI tomonidan yaratilgan va hali inson tekshiruvidan o‘tmagan.",
        "- Kitob gaplari (`origin=book`) HSK 标准教程 1–3 matnidan OCR orqali olingan; manba huquqlari litsenziya maydonida ko‘rsatilgan.",
        "",
        "## Litsenziya",
        "",
        *[f"- {l}" for l in licenses],
        "",
        "## Iqtibos",
        "",
        f"O‘zbek-xitoy parallel korpusi, release {version} ({today}). Ochiq ilmiy resurs.",
        "",
    ]
    path.write_text("\n".join(lines), encoding="utf-8")


def write_croissant(rows, path, version, today):
    doc = {
        "@context": {"@vocab": "https://schema.org/", "cr": "http://mlcommons.org/croissant/"},
        "@type": "Dataset",
        "name": "uzbek-chinese-parallel-corpus",
        "description": "Parallel Chinese–Uzbek sentence pairs (HSK 1–3) with pinyin and audio.",
        "version": version,
        "datePublished": today,
        "inLanguage": ["zh", "uz"],
        "numberOfRecords": len(rows),
        "license": sorted({r.get("license") or "" for r in rows if r.get("license")}),
        "distribution": [
            {"@type": "cr:FileObject", "name": "corpus.jsonl", "encodingFormat": "application/jsonl"},
            {"@type": "cr:FileObject", "name": "corpus.csv", "encodingFormat": "text/csv"},
            {"@type": "cr:FileObject", "name": "corpus.tmx", "encodingFormat": "application/x-tmx+xml"},
        ],
        "recordSet": [{
            "@type": "cr:RecordSet",
            "name": "pairs",
            "field": [{"@type": "cr:Field", "name": n} for n in
                      ["id", "zh_hans", "pinyin", "uz", "hsk_level", "target_word",
                       "origin", "status", "checked", "source", "license", "audio"]],
        }],
    }
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", required=True, help="semantic version, e.g. 1.0.0")
    a = ap.parse_args()
    if not VERSION_RE.match(a.version):
        raise SystemExit("version must look like 1.2.3")

    rows = load(SOURCE)
    out = ROOT / "releases" / f"v{a.version}"
    out.mkdir(parents=True, exist_ok=True)
    today = date.today().isoformat()

    write_jsonl(rows, out / "corpus.jsonl")
    write_csv(rows, out / "corpus.csv")
    write_tmx(rows, out / "corpus.tmx", a.version)
    write_datasheet(rows, out / "datasheet.md", a.version, today)
    write_croissant(rows, out / "croissant.json", a.version, today)

    sums = []
    for name in ["corpus.jsonl", "corpus.csv", "corpus.tmx", "datasheet.md", "croissant.json"]:
        digest = hashlib.sha256((out / name).read_bytes()).hexdigest()
        sums.append(f"{digest}  {name}")
    (out / "SHA256SUMS.txt").write_text("\n".join(sums) + "\n", encoding="utf-8")
    print(f"release v{a.version}: {len(rows)} records -> {out}")


if __name__ == "__main__":
    main()
