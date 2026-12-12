"""Build the lesson -> words map for the textbook (HSK标准教程 1-3) search filter.

Input:  data/hsk-textbook-words.jsonl (extracted from the student-book
        生词/词语总表 appendices: main list, 超纲词, 旧字新词, 补充 sections).
Output: lib/hsk_lessons.json + site/hsk_lessons.json
        [{"id":"1-3","book":1,"lesson":3,"title":"你叫什么名字",
          "title_en":"What's your name","words":[...]}, ...,
         {"id":"1-supp","book":1,"lesson":null,"title":"补充词汇",...}]

Consumed by lib/search.js (?lesson= filter on target_word) and by the
frontend search-select (site/app.js). Run standalone or via
prepare_vercel.py (which calls build()).
"""
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

TITLES = {
    1: [("你好", "Hello"), ("谢谢你", "Thank you"), ("你叫什么名字", "What's your name"),
        ("她是我的汉语老师", "She is my Chinese teacher"), ("她女儿今年二十岁", "Her daughter is 20 years old this year"),
        ("我会说汉语", "I can speak Chinese"), ("今天几号", "What's the date today"),
        ("我想喝茶", "I'd like some tea"), ("你儿子在哪儿工作", "Where does your son work"),
        ("我能坐这儿吗", "Can I sit here"), ("现在几点", "What's the time now"),
        ("明天天气怎么样", "What will the weather be like tomorrow"),
        ("他在学做中国菜呢", "He is learning to cook Chinese food"),
        ("她买了不少衣服", "She has bought quite a few clothes"),
        ("我是坐飞机来的", "I came here by air")],
    2: [("九月去北京旅游最好", "September is the best time to visit Beijing"),
        ("我每天六点起床", "I get up at six every day"),
        ("左边那个红色的是我的", "The red one on the left is mine"),
        ("这个工作是他帮我介绍的", "He recommended me for this job"),
        ("就买这件吧", "Take this one"),
        ("你怎么不吃了", "Why don't you eat more"),
        ("你家离公司远吗", "Do you live far from your company"),
        ("让我想想再告诉你", "Let me think about it and I'll tell you later"),
        ("题太多，我没做完", "There were too many questions; I didn't finish all of them"),
        ("别找了，手机在桌子上呢", "Stop looking for your cell phone; it's on the desk"),
        ("他比我大三岁", "He is three years older than me"),
        ("你穿得太少了", "You wear too little"),
        ("门开着呢", "The door is open"),
        ("你看过那个电影吗", "Have you seen that movie"),
        ("新年就要到了", "The New Year is coming")],
    3: [("周末你有什么打算", "What's your plan for the weekend"),
        ("他什么时候回来", "When will he come back"),
        ("桌子上放着很多饮料", "There are plenty of drinks on the table"),
        ("她总是笑着跟客人说话", "She always smiles when talking to customers"),
        ("我最近越来越胖了", "I am getting fatter and fatter lately"),
        ("怎么突然找不到了", "Why are they suddenly missing"),
        ("我跟她都认识五年了", "I've known her for five years"),
        ("你去哪儿我就去哪儿", "I'll go wherever you go"),
        ("她的汉语说得跟中国人一样好", "She speaks Chinese like a native"),
        ("数学比历史难多了", "Maths is much harder than history"),
        ("别忘了把空调关了", "Don't forget to turn off the air conditioner"),
        ("把重要的东西放在我这儿吧", "Leave the important items with me"),
        ("我是走回来的", "I walked back"),
        ("你把水果拿过来", "Please bring the fruit here"),
        ("其他都没什么问题", "The rest of them are all OK"),
        ("我现在累得下了班就想睡觉", "I am so tired that I want to do nothing but sleep after work"),
        ("谁都有办法看好你的“病”", 'Everybody is able to cure your "disease"'),
        ("我相信他们会同意的", "I believe they'll agree"),
        ("你没看出来吗", "Didn't you recognise him"),
        ("我被他影响了", "I've been influenced by him")],
}

# Pattern entries expand to their searchable head words (a sentence can only
# carry one target_word, e.g. 不但…而且… is targeted at 不但).
EXPANSIONS = {
    "不但而且": ["不但", "而且"],
    "太……了": ["太"],
    "只有": ["只有"],
}


def _strip_acc(s):
    s = unicodedata.normalize("NFD", (s or "").lower().replace("ü", "v"))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z]", "", s)


def build():
    words_path = ROOT / "data" / "hsk-textbook-words.jsonl"
    entries = [json.loads(l) for l in words_path.read_text(encoding="utf-8").splitlines() if l.strip()]
    groups = {}
    for e in entries:
        book, lesson = e["level"], e.get("lesson")
        key = (book, lesson)
        g = groups.setdefault(key, {"book": book, "lesson": lesson, "words": set()})
        expansions = EXPANSIONS.get(e["word"], [e["word"]])
        for w in expansions:
            if w:
                g["words"].add(w)
    lessons = []
    for (book, lesson) in sorted(groups, key=lambda k: (k[0], k[1] is None, k[1] or 0)):
        g = groups[(book, lesson)]
        if lesson is None:
            lessons.append({"id": f"{book}-supp", "book": book, "lesson": None,
                            "title": "补充词汇", "title_en": "Supplementary Vocabulary",
                            "words": sorted(g["words"], key=_strip_acc)})
        else:
            title, title_en = TITLES[book][lesson - 1]
            lessons.append({"id": f"{book}-{lesson}", "book": book, "lesson": lesson,
                            "title": title, "title_en": title_en,
                            "words": sorted(g["words"], key=_strip_acc)})
    text = json.dumps(lessons, ensure_ascii=False, indent=1) + "\n"
    (ROOT / "lib" / "hsk_lessons.json").write_text(text, encoding="utf-8")
    (ROOT / "site" / "hsk_lessons.json").write_text(text, encoding="utf-8")
    print(f"hsk_lessons: {len(lessons)} groups, {sum(len(g['words']) for g in lessons)} word slots")
    return lessons


if __name__ == "__main__":
    build()
