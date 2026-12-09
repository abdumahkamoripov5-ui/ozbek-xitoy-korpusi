"""Chinese word segmentation (zh_seg) and sentence HSK level.

Uses jieba when available; falls back to greedy longest-match against the
HSK 1-3 word list. Sentence HSK level = highest level among its words.
"""
import json
import logging
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

try:
    import jieba
    logging.getLogger("jieba").setLevel(logging.ERROR)
    jieba.initialize()
except Exception:
    jieba = None

_level = None
_maxlen = 0


def word_levels():
    """word -> lowest HSK band it appears at (from data/hsk30-words-1-3.jsonl)."""
    global _level, _maxlen
    if _level is None:
        _level = {}
        path = ROOT / "data" / "hsk30-words-1-3.jsonl"
        for line in path.read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            _level.setdefault(r["word"], r["hsk_level"])
        _maxlen = max(len(w) for w in _level)
    return _level


def _has_cjk(s):
    return any("\u4e00" <= c <= "\u9fff" for c in s)


def segment_tokens(zh):
    if jieba is not None:
        return [t for t in jieba.cut(zh) if t.strip() and _has_cjk(t)]
    words = word_levels()
    out, i = [], 0
    while i < len(zh):
        if not _has_cjk(zh[i]):
            i += 1
            continue
        for ln in range(min(_maxlen, len(zh) - i), 1, -1):
            tok = zh[i:i + ln]
            if tok in words:
                out.append(tok)
                i += ln
                break
        else:
            out.append(zh[i])
            i += 1
    return out


def segment(zh):
    """Space-separated segmented form, e.g. '我 是 大学生'."""
    return " ".join(segment_tokens(zh))


def sentence_hsk(zh):
    """Highest HSK band among segmented words found in the HSK list (default 1)."""
    levels = word_levels()
    found = [levels[t] for t in segment_tokens(zh) if t in levels]
    return max(found) if found else 1
