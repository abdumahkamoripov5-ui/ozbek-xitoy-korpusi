"""Unit tests for scripts/import_to_supabase.py pure helpers.
Run: python -m unittest tests.test_import -v
No network, no Supabase credentials needed."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import import_to_supabase as imp  # noqa: E402


class TestNormalize(unittest.TestCase):
    def test_zh_strips_punctuation_and_space(self):
        self.assertEqual(imp.normalize_zh("我是 学生。"), imp.normalize_zh("我是学生"))
        self.assertEqual(imp.normalize_zh("我是学生！"), "我是学生")

    def test_uz_apostrophes(self):
        self.assertEqual(imp.normalize_uz("O‘QITUVCHI"), "o'qituvchi")
        self.assertEqual(imp.normalize_uz("oʼqituvchi"), "o'qituvchi")

    def test_pinyin_tones_stripped(self):
        self.assertEqual(imp.normalize_pinyin("wǒ shì xuésheng."), "wo shi xuesheng.")
        self.assertEqual(imp.normalize_pinyin("lǚxíng"), "luxing")


class TestBuildRow(unittest.TestCase):
    REC = {"zh_hans": "我是学生。", "uz": "Men talabaman.", "pinyin": "wǒ shì xuésheng.",
           "domain": "talim", "target_word": "学生", "audio": "audio/uzhz-000001.mp3"}

    def test_corpus_row_is_approved_but_never_reviewed(self):
        row = imp.build_row(self.REC, "corpus")
        self.assertEqual(row["status"], "approved")
        self.assertNotIn("reviewed_by", row)          # checked=false by design
        self.assertIsNone(imp.validate_row(row))
        self.assertEqual(row["audio_url"], "audio/uzhz-000001.mp3")

    def test_user_row_uses_source_text(self):
        row = imp.build_row({**self.REC, "source_text": "Kitob"}, "user")
        self.assertEqual(row["source"], "Kitob")

    def test_unknown_domain_becomes_null_not_error(self):
        row = imp.build_row({**self.REC, "domain": "???"}, "corpus")
        self.assertIsNone(row["domain"])

    def test_validation(self):
        self.assertIsNotNone(imp.validate_row({**self.REC, "zh": "no han", "uz": "x", "source": "s", "hsk": 1}))
        bad = imp.build_row({**self.REC, "zh_hans": "hello"}, "corpus")
        self.assertIsNotNone(imp.validate_row(bad))


class TestDedupe(unittest.TestCase):
    def test_keeps_first_per_norm(self):
        rows = [imp.build_row(r, "corpus") for r in (
            {"zh_hans": "我是学生。", "uz": "a", "pinyin": "", "domain": "talim"},
            {"zh_hans": "我是学生", "uz": "b", "pinyin": "", "domain": "talim"},
            {"zh_hans": "她是老师。", "uz": "c", "pinyin": "", "domain": "talim"},
        )]
        unique, dups = imp.dedupe(rows)
        self.assertEqual(len(unique), 2)
        self.assertEqual(dups, 1)


if __name__ == "__main__":
    unittest.main()
