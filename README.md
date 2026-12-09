# O‘zbekcha ↔ Xitoycha korpus

Til o‘rganuvchilar va tarjimonlar uchun parallel (ikkala yo‘nalishda ham ishlaydigan) gaplar korpusi.

## Qarorlar

- **Manba darajasi:** Yangi HSK 3.0 — 2021-yil standarti (GF 0025-2021) 1–3-bandi, jami 2 245 so‘z (2 194 noyobi).
- **Hajm:** 10 000 gap. Har noyob so‘zga kamida 4 gap, qolgani teng taqsimlanadi (`data/plan-10000.csv`).
- **Sohalar (12):** kundalik, oila_shaxsiy, talim, ish_kasb, biznes_savdo,
  qurilish_texnika, sogliq, sayohat_transport, qishloq_xojaligi,
  madaniyat_jamiyat, ovqat_uy, tabiat_obhavo.
- **Har gapda:** xitoycha (soddalashtirilgan) + pinyin (ohang belgili, avtomatik yasaladi) + o‘zbekcha + mp3 ovoz.
- **Ovoz:** edge-tts, `zh-CN-XiaoxiaoNeural` ovozi, har gapga alohida `audio/uzhz-XXXXXX.mp3`.

## Fayllar

| Fayl | Nima |
|---|---|
| `data/hsk30-band1..3.csv` | Yuklab olingan HSK 3.0 so‘zlar ro‘yxati (manba pastda) |
| `data/hsk30-words-1-3.csv/.jsonl` | Birlashtirilgan ro‘yxat (2 245 qator) |
| `data/plan-10000.csv` | 10 000 gaplik ishlab chiqarish rejasi (88 partiya, har biriga so‘z+soha) |
| `data/fragments/batch-*.jsonl` | AI yozgan xom partiyalar (tekshirilmagan) |
| `data/corpus.jsonl` | **Asosiy korpus** — tekshirilgan, pinyin qo‘shilgan yakuniy fayl |
| `data/corpus.csv` / `data/corpus.xlsx` | Excelda ochiladigan nusxalar (avtomatik yasaladi) |
| `data/coverage.csv` | Har so‘z nechta gapda qatnashgani |
| `audio/` | Har gapga mp3 (10 000 fayl) |
| `site/` | **Veb-sayt**: `index.html` — qidiruv, HSK/soha filtrlari, pinyin/o‘zbekcha ko‘rsatish tugmalari, ovoz ijrosi |
| `scripts/build_site.py` | `site/data.json` ni korpusdan yangilaydi |

## Buyruqlar

```powershell
pip install -r requirements.txt
python scripts/build_wordlist.py   # band CSVlarini birlashtirish (qayta yuklashdan keyin)
python scripts/make_plan.py        # 10 000 lik rejani qayta qurish
python scripts/build_corpus.py     # fragmentlarni tekshirib corpus.jsonl ga yig‘ish
python scripts/make_audio.py       # yetishmayotgan ovozlarni yasash
python scripts/export_corpus.py    # csv/xlsx + coverage yangilash
python scripts/build_site.py       # site/data.json yangilash
```

saytni ochish (shu papkada, yangi gap qo‘shish API si bilan):

```powershell
python scripts/server.py 8000
```

Keyin brauzerda: http://localhost:8000/site/

Oddiy `python -m http.server 8000` ham saytni ko‘rsatadi, lekin gap qo‘shish shaklidagi tugma serverga saqlay olmaydi (faqat brauzer `localStorage`ga saqlanadi).

Yangi partiya: `plan-10000.csv`dan navbatdagi `batch-XXX` qatorlari olinadi,
AI har qatorga xitoycha gap + o‘zbekcha tarjima yozib `data/fragments/`ga qo‘yadi,
keyin yuqoridagi uchta buyruq ketma-ket ishga tushiriladi.

## Sifat holati (`status` maydoni)

- `draft_ai` — AI yozgan, dasturiy tekshiruvdan (so‘z borligi, takror yo‘qligi, format) o‘tgan. **Hozir hammasi shu holatda.**
- `verified` — odam (xitoy tilini biladigan kishi) tekshirib tasdiqlagach qo‘yiladi.
  “Mukammal” deb faqat `verified` bo‘lgan gaplarni aytish mumkin.

Pinyin avtomatik yasaladi: ko‘p ma’noli belgilar (多音字) kamdan-kam noto‘g‘ri chiqishi mumkin — tekshiruvda shu ham qaraladi.

## Sayt (MVP)

- **Qidiruv:** so‘z/ibora bo‘yicha (xitoycha, o‘zbekcha, pinyin), yo‘nalish tanlash (Xitoycha→O‘zbekcha / aksincha), «butun so‘z» rejimi, topilgan so‘zni ikkala tomonda belgilash (`<mark>`). Natija kartasi: chapda X, o‘ngda Y (yo‘nalishga qarab almashadi), pastda manba, janr, HSK daraja va ovoz tugmasi. Pinyin xitoycha matn ostida ko‘rsatiladi.
- **Statistika:** gaplar soni, noyob HSK so‘zlar, ovozli/tekshirilgan gaplar, daraja va sohalar bo‘yicha taqsimot, eng ko‘p uchraydigan o‘zbekcha so‘zlar va xitoycha belgilar diagrammalari.
- **Gap qo‘shish:** X gap, Y tarjima, manba (majburiy), soha — `POST /api/pairs` orqali yozuv `data/pending.jsonl` ga tushadi (korpusga kirmaydi). Admin `site/admin.html` panelda (token: `data/.admin_token`, gitignored) **Tasdiqlash** bosgach yozuv `data/additions.jsonl` ga o‘tadi va sayt korpusiga qo‘shiladi; **Rad etish** — `data/rejected.jsonl` ga yoziladi.
- **Korpus haqida:** model tushuntirishi, manba/litsenziya, yuklab olish — JSON (`data.json`), TSV, TMX.
- **Ma’lumot modeli** (`site/data.json`): `id` (son), `uid`, `text_x` (xitoycha), `text_y` (o‘zbekcha), `pinyin`, `audio`, `hsk_level`, `target_word`, `genre` (soha), `source` (manba), `year` (hozircha `null`), `license`, `checked` (faqat `verified` yozuvlarda `true`).

## Vercelga joylash

```powershell
python scripts/prepare_vercel.py        # vercel-deploy/ ga yassi nusxa yasaydi (ovozsiz, ~5 MB)
cd vercel-deploy
vercel deploy --prod --yes --project ozbek-xitoy-korpusi --create-if-missing
# (--create-if-missing faqat birinchi marta kerak; keyingi deploylarda tashlab ketish mumkin)
```

**Production:** https://ozbek-xitoy-korpusi.vercel.app

- Ovozlar (155 MB) Vercel paketiga kirmaydi (statik limitlardan katta): saytdagi pleer lokal fayl bo‘lmasa, GitHub’dagi ochiq repo raw fayllariga (`raw.githubusercontent.com/.../main/audio/...`) o‘tadi.
- «Gap qo‘shish» shakli Vercelda server API siz ishlaydi — yozuv faqat brauzer `localStorage`ga “tekshiruvda (faqat bu brauzerda)” deb saqlanadi, admin uni ko‘rmaydi. Admin moderatsiyasi lokal `scripts/server.py` + `site/admin.html` orqali ishlaydi.
- `vercel-deploy/` generatsiya qilingan papka — gitga kirmaydi.

## Supabase (auth va baza)

Sayt Supabase bilan ishlashga tayyor: `site/config.js`dagi `SUPABASE_URL` / `SUPABASE_ANON_KEY` to‘ldirilsa, mehmon faqat tanishtiruvni ko‘radi, qidiruv/hissa/profil faqat kirgandan keyin ochiladi.

Kalitsiz ikki rejim bor: **lokal server** (`scripts/server.py`, http://localhost:8000) — haqiqiy hisoblar shu kompyuterda (`data/users.json`, parollar pbkdf2 hash bilan; birinchi ro‘yxatdan o‘tgan foydalanuvchi admin bo‘ladi, boshqalarni admin token bilan `POST /api/admin/promote` orqali admin qilish mumkin), mehmon faqat tanishtiruvni ko‘radi; **statik Vercel** — demo hisoblar faqat brauzerda (`localStorage`, boshqa qurilmada ishlamaydi), qidiruv ochiq.

1. [supabase.com](https://supabase.com)da hisob yarating va **New project** oching (nom, mintaqa, DB parol).
2. **SQL Editor**da `supabase/schema.sql` mazmunini Run qiling (profiles, pairs, RLS, triggerlar).
3. **Table Editor → pairs → Import data**: `supabase/seed_pairs.csv`ni yuklang (10 000 approved gap, `zh_seg` va HSK hisoblangan).
4. **Authentication → Providers → Email**: yoqilgan bo‘lsin. MVP sinovi uchun **Confirm email**ni o‘chiring (aks holda ro‘yxatdan o‘tishda email tasdig‘i talab qilinadi).
5. Birinchi admin: saytda o‘z emailingiz bilan ro‘yxatdan o‘ting, keyin SQL Editor’da:
   `update public.profiles set role = 'admin' where email = 'abdumahkamoripov5@gmail.com';`
   Boshqa adminlar ham shu buyruq bilan (email almashtirib) qo‘shiladi.
6. Loyiha **Settings → API** dan URL va `anon` kalitni oling. Lokal tayyorlash uchun env sozlang, keyin deploy qiling:

```powershell
$env:SUPABASE_URL="https://<loyiha-ref>.supabase.co"
$env:SUPABASE_ANON_KEY="<anon public key>"
python scripts/prepare_vercel.py
cd vercel-deploy; vercel deploy --prod --yes --project ozbek-xitoy-korpusi
```

Eslatma: `anon` kalit ochiq (brauzerda ko‘rinadi) — ma’lumot RLS bilan himoyalangan. `service_role` kalitni saytga yoki gitga **hech qachon** qo‘ymang.

## Holat

- **Tayyor: 10 000 / 10 000 gap**, xatosiz (validator: 0 error, reja bilan to‘liq mos).
- Har noyob so‘z (2 194/2 194) 4–5 gapda qatnashadi. Darajalar bo‘yicha: HSK1 — 2 266, HSK2 — 3 409, HSK3 — 4 325.
- Ovoz: **10 000/10 000 mp3** (jami ~155 MB).
- `data/corpus.csv`, `data/corpus.xlsx` va `site/data.json` (10 000 yozuv) yangilangan.

## Manba

So‘zlar ro‘yxati: HSK University (hskuniversity.com) nashri, CC BY 4.0,
GitHub: `ayman-ezz/hsk-3.0-word-list`.
Ro‘yxat Xitoy Xalq Respublikasi Ta’lim vazirligi standarti GF 0025-2021 ilovasidan olingan.
Eslatma: 2025-yilda chiqqan yangi imtihon dasturining (2026-yil iyuldan kuchda) daraja taqsimoti boshqacha — biz 2021 standartini asos qildik.
