"""OCR the scanned HSK student books (hsk-books/*.pdf) page by page.

The PDFs are image scans (little or no text layer), so every page is rendered
to an image and read with RapidOCR (Chinese + English, runs offline).

Output: data/ocr/<book-id>/page-XXXX.json, one file per page:
    {"book": "hsk1", "page": 31, "lines": [{"text": "...", "score": 0.98, "box": [[x,y],...]}]}

Resumable: pages whose JSON already exists are skipped, so an interrupted
run continues where it stopped.

Usage (from repo root):
    python scripts/ocr_hsk_books.py              # all books
    python scripts/ocr_hsk_books.py hsk2 --limit 5   # test a few pages
"""
import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BOOKS = {
    "hsk1": ROOT / "hsk-books" / "HSK-1 SB.pdf",
    "hsk2": ROOT / "hsk-books" / "HSK-2-SB.pdf",
    "hsk3": ROOT / "hsk-books" / "HSK3 SB.pdf",
}
OUT = ROOT / "data" / "ocr"
SCALE = 2.5  # ~180 dpi: enough for small Chinese characters


def main(argv=None):
    import numpy as np
    import pypdfium2 as pdfium
    from rapidocr_onnxruntime import RapidOCR

    ap = argparse.ArgumentParser()
    ap.add_argument("books", nargs="*", default=list(BOOKS), help="hsk1 hsk2 hsk3")
    ap.add_argument("--limit", type=int, default=0, help="max pages per book (testing)")
    args = ap.parse_args(argv)

    ocr = RapidOCR()
    for book in args.books:
        pdf = pdfium.PdfDocument(str(BOOKS[book]))
        n = len(pdf) if not args.limit else min(args.limit, len(pdf))
        out_dir = OUT / book
        out_dir.mkdir(parents=True, exist_ok=True)
        t0 = time.time()
        done = 0
        for i in range(n):
            target = out_dir / f"page-{i + 1:04d}.json"
            if target.exists():
                continue
            img = pdf[i].render(scale=SCALE).to_pil().convert("RGB")
            result, _ = ocr(np.array(img))  # RapidOCR takes numpy arrays, not PIL images
            lines = []
            for box, text, score in (result or []):
                lines.append({"text": text, "score": round(float(score), 3),
                              "box": [[round(x) for x in p] for p in box]})
            target.write_text(json.dumps({"book": book, "page": i + 1, "lines": lines},
                                         ensure_ascii=False), encoding="utf-8")
            done += 1
            if done % 10 == 0:
                print(f"{book}: {i + 1}/{n} pages ({time.time() - t0:.0f}s)", flush=True)
        print(f"{book}: finished {n} pages, {done} new", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
