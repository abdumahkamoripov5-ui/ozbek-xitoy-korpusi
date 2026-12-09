"""Generate mp3 audio for every corpus sentence that has none (edge-tts).

Voice: zh-CN-XiaoxiaoNeural (female). Run: python scripts/make_audio.py [--limit N]
Updates the "audio" field in data/corpus.jsonl afterwards.
"""
import argparse
import asyncio
import json
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
VOICE = "zh-CN-XiaoxiaoNeural"
SEMAPHORE = asyncio.Semaphore(5)


async def one(rec):
    path = ROOT / "audio" / f"{rec['id']}.mp3"
    path.parent.mkdir(parents=True, exist_ok=True)
    async with SEMAPHORE:
        for _ in range(3):
            try:
                await edge_tts.Communicate(rec["zh_hans"], VOICE).save(str(path))
                if path.stat().st_size > 0:
                    rec["audio"] = f"audio/{rec['id']}.mp3"
                    return True
            except Exception as e:
                print("retry", rec["id"], e)
                await asyncio.sleep(2)
    return False


async def main(limit):
    corpus = ROOT / "data" / "corpus.jsonl"
    records = [json.loads(l) for l in corpus.read_text(encoding="utf-8").splitlines() if l.strip()]
    def has_audio(r):
        p = ROOT / "audio" / f"{r['id']}.mp3"
        return p.exists() and p.stat().st_size > 0

    todo = [r for r in records if not has_audio(r)]
    if limit:
        todo = todo[:limit]
    print(f"audio missing: {len(todo)} of {len(records)}")
    results = await asyncio.gather(*(one(r) for r in todo))
    for r in records:
        p = ROOT / "audio" / f"{r['id']}.mp3"
        r["audio"] = f"audio/{r['id']}.mp3" if p.exists() and p.stat().st_size > 0 else None
    corpus.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in records) + "\n",
                      encoding="utf-8")
    print(f"done ok={sum(results)} failed={len(results) - sum(results)}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    asyncio.run(main(a.limit))
