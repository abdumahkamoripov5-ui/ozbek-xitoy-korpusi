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

## Autentifikatsiya va xavfsizlik

Loyihada uchta alohida rejim mavjud:

1. **Supabase (production uchun tavsiya):** `site/config.js` ichida loyiha URL va faqat `anon`/publishable kalit bo‘ladi. Parol Supabase Auth orqali tekshiriladi; Supabase SDK access JWT va refresh tokenni boshqaradi. Postgres RLS `auth.uid()` asosida ruxsatni tekshiradi. `service_role`/secret kalit hech qachon brauzerga yoki GitHub’ga joylanmaydi.
2. **Lokal server:** `python scripts/server.py 8000` orqali. Parollar `data/users.json` ichida individual salt bilan PBKDF2-HMAC-SHA256 (600 000 iteratsiya) hash ko‘rinishida saqlanadi. Login vaqtida server tasodifiy session token yaratadi; faqat SHA-256 xeshi `data/sessions.json` ichida saqlanadi. Brauzerga `HttpOnly; SameSite=Lax` cookie beriladi (30 kun). Har API so‘rovida cookie xeshi tekshiriladi. Lokal server faqat `127.0.0.1` ga bind qilinadi va production hosting o‘rnini bosmaydi.
3. **Statik demo:** Supabase config va lokal API bo‘lmasa, demo hisoblar faqat brauzer `localStorage`ida saqlanadi. Bu haqiqiy autentifikatsiya emas; boshqa qurilmada ishlamaydi va maxfiy ma’lumotlar uchun yaroqsiz.

### Request flow
- **Register:** browser → `POST /api/auth/register` (lokal) yoki `supabase.auth.signUp` → account/profil yaratiladi → cookie/JWT olinadi.
- **Login:** browser → `POST /api/auth/login` yoki `signInWithPassword` → parol tekshiriladi → session cookie/JWT.
- **Me:** `GET /api/auth/me` cookie sessiyasini tekshiradi; Supabase rejimida SDK `getSession()` va `onAuthStateChange` ishlatiladi.
- **Protected API:** cookie yoki Supabase JWT bilan foydalanuvchi aniqlanadi; Supabase ma’lumotlarida RLS, lokal API’da server-side user/role tekshiruvi ishlaydi.
- **Contributions:** `POST /api/pairs` faqat login bo‘lgan foydalanuvchiga; yozuv `pending` navbatiga tushadi. Admin tasdiqlaydi yoki rad etadi.
- **Password reset:** Supabase rejimida email tiklash havolasi; lokal rejimda SMTP yo‘q; demo rejimda tiklash mavjud emas.

### Credential va token qoidalari
- `SUPABASE_ANON_KEY` — public client kalit; xavfsizlik RLS policy’lariga tayanadi. `service_role` kaliti RLS’ni chetlab o‘tadi va maxfiy qolishi shart.
- Lokal parollar ochiq matnda yozilmaydi. Session tokenning o‘zi serverda saqlanmaydi, faqat xeshi saqlanadi.
- Admin token `data/.admin_token` faylida yoki `CORPUS_ADMIN_TOKEN` muhit o‘zgaruvchisida. Tokenni terminal logiga, brauzer kodiga yoki repoga qo‘ymang. Admin panel tokenni `sessionStorage`da saqlaydi; foydalanib bo‘lgach tabni yoping.
- `data/users.json`, `data/sessions.json`, `data/.admin_token`, `data/pending.jsonl`, `data/rejected.jsonl` va `data/additions.jsonl` ommaviy statik fayl sifatida berilmasligi kerak. Ular `.gitignore`da ham turishi kerak.
- Lokal server internetga ochiq host uchun mo‘ljallanmagan. Public production uchun HTTPS, Supabase Auth, RLS, email tasdig‘i va kuchli admin nazorati kerak.

### Supabase sozlash
1. Supabase’da loyiha yarating va SQL Editor’da `supabase/schema.sql` faylini ishga tushiring.
2. **Authentication → Providers → Email** bo‘limida Email provider’ni yoqing. Production’da email confirmation’ni yoqilgan qoldiring.
3. `profiles` va `pairs` jadvallaridagi RLS policy’larni o‘chirmang. Foydalanuvchi faqat o‘z profilining ruxsat etilgan maydonlarini yangilashi va o‘z hissasini `pending` holatida kiritishi mumkin.
4. Birinchi adminni faqat ishonchli Supabase SQL Editor’dan belgilang: `update public.profiles set role = 'admin' where email = 'sizning@email.uz';`
5. Settings → API’dan project URL va public `anon`/publishable key oling. `.gitignore`dagi `site/config.js` faylini lokal yarating:
   ```js
   window.SUPABASE_URL = 'https://<project-ref>.supabase.co';
   window.SUPABASE_ANON_KEY = '<public-anon-key>';
   ```
6. Vercel env’da faqat public client qiymatlarini kiriting va deploy qiling. `service_role` yoki database password’ni `site/` ichiga qo‘ymang.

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
