# O‘zbek-xitoy o‘quv parallel korpusi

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
| `site/` | **Veb-sayt**: `index.html` — qidiruv, HSK/dars filtrlari, pinyin/o‘zbekcha ko‘rsatish tugmalari, ovoz ijrosi |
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

Ikki alohida maydon bor:

- `status` — yozuv korpusda nashr etilganmi: `approved` (korpusga kiritilgan) yoki `pending`/`rejected` (foydalanuvchi hissalari uchun). Import qilingan AI gaplari `approved`.
- `checked` — odam (xitoy tilini biladigan kishi) tekshirganmi. Hozircha AI gaplarning hammasi `checked: false`; faqat admin tasdiqlagan foydalanuvchi hissalari `true`.
  “Mukammal” deb faqat `checked: true` gaplarni aytish mumkin.

Pinyin avtomatik yasaladi: ko‘p ma’noli belgilar (多音字) kamdan-kam noto‘g‘ri chiqishi mumkin — tekshiruvda shu ham qaraladi.

## Sayt (MVP)

- **Qidiruv:** so‘z/ibora bo‘yicha (xitoycha, o‘zbekcha, pinyin), yo‘nalish tanlash (Xitoycha→O‘zbekcha / aksincha), «butun so‘z» rejimi, 《HSK标准教程》1–3 darslari (mavzulari) bo‘yicha filtr (`?lesson=1-3`…; ma’lumot: `data/hsk-textbook-words.jsonl` → `lib/hsk_lessons.json`), sevimlilar/to‘plamlar (☆ tugmasi; lokal yoki sinxron `?/api/favorites`), xato-xabar tugmasi (⚑ → admin navbati), topilgan so‘zni ikkala tomonda belgilash (`<mark>`). Natija kartasi: chapda X, o‘ngda Y (yo‘nalishga qarab almashadi), pastda manba, janr, HSK daraja va ovoz tugmasi. Pinyin xitoycha matn ostida ko‘rsatiladi.
- **Statistika:** gaplar soni, noyob HSK so‘zlar, ovozli/tekshirilgan gaplar, daraja bo‘yicha taqsimot, eng ko‘p uchraydigan o‘zbekcha so‘zlar va xitoycha belgilar diagrammalari.
- **Gap qo‘shish:** X gap, Y tarjima, manba (majburiy), soha — `POST /api/pairs` orqali yozuv `data/pending.jsonl` ga tushadi (korpusga kirmaydi). Admin `site/admin.html` panelda (token: `data/.admin_token`, gitignored) **Tasdiqlash** bosgach yozuv `data/additions.jsonl` ga o‘tadi va sayt korpusiga qo‘shiladi; **Rad etish** — `data/rejected.jsonl` ga yoziladi.
- **Korpus haqida:** model tushuntirishi, manba/litsenziya, yuklab olish — JSON (`data.json`), TSV, TMX.
- **Ma’lumot modeli** (`site/data.json`): `id` (son), `uid`, `zh` (xitoycha), `zh_seg` (so‘zlarga bo‘lingan), `pinyin`, `uz` (o‘zbekcha), `hsk` (1–3), `source` (manba), `checked` (odam tekshiruvi), `target_word`. `source`, `license`, `status`, `year` va `audio` (`audio/<uid>.mp3`) ko‘pchilik yozuvda bir xil bo‘lgani uchun faylda saqlanmaydi — `site/app.js` `loadData()` ularni qayta tiklaydi (`scripts/build_site.py` `SITE_DEFAULTS` bilan sinxron).

## Vercelga joylash (production backend bilan)

Production arxitekturasi: statik sayt + Vercel serverless funksiyalari (`api/`) + Supabase (PostgreSQL/Auth + RLS). Lokal `scripts/server.py` faqat development uchun — Vercel uni ishga tushirmaydi. To‘liq yo‘riqnoma: `docs/DEPLOYMENT.md`, API shartnomasi: `docs/API.md`, audit: `docs/BACKEND_AUDIT.md`.

```powershell
$env:SUPABASE_URL="https://<loyiha-ref>.supabase.co"
$env:SUPABASE_ANON_KEY="<anon public kalit>"
python scripts/prepare_vercel.py --strict   # vercel-deploy/: sayt + api/ + lib/ (ovozsiz)
cd vercel-deploy
vercel deploy --prod --yes --project ozbek-xitoy-korpusi --create-if-missing
# (--create-if-missing faqat birinchi marta kerak; keyingi deploylarda tashlab ketish mumkin)
```

**Production:** https://ozbek-xitoy-korpusi.vercel.app

- `--strict`: Supabase env yo‘q bo‘lsa build **to‘xtaydi** (jim demo rejimga tushish yo‘q). `SUPABASE_SERVICE_ROLE_KEY` ham Vercel project enviga qo‘ying (faqat server funksiyalari uchun; frontga/gitga hech qachon chiqmaydi).
- API: `GET/POST /api/pairs`, `GET /api/pairs/:id`, `GET /api/my/contributions`, `GET /api/stats`, `GET /api/health`, admin (`/api/admin/pending|pairs|users|stats`, `POST /api/admin/pairs/:id/approve|reject`) va `/api/auth/*` wrapperlar. Admin huquqi har bir so‘rovda serverda tekshiriladi, harakatlar `audit_logs`ga yoziladi.
- Ovozlar (155 MB) Vercel paketiga kirmaydi (statik limitlardan katta): saytdagi pleer lokal fayl bo‘lmasa, GitHub’dagi ochiq repo raw fayllariga (`raw.githubusercontent.com/.../main/audio/...`) o‘tadi.
- `vercel-deploy/` generatsiya qilingan papka — gitga kirmaydi. Muqobil: repo ildizidan GitHub-ulanishli deploy (ildiz `vercel.json` + `scripts/write_config.mjs --strict`).

## Autentifikatsiya va xavfsizlik

Production **Supabase Auth + Vercel serverless API + PostgreSQL RLS** rejimida ishlaydi. Frontend auth uchun Supabase JS klientidan, ma’lumotlar esa `/api/*` endpointlaridan foydalanuvchining JWTsi bilan foydalanadi. RLS va serverdagi rol tekshiruvlari ruxsatlarni enforce qiladi. `service_role` kaliti faqat server funksiyalari va import skriptida ishlatiladi; u brauzerga yoki repoga kiritilmaydi. `.env` fayllari gitignored; `.env.example`da faqat joy tutgichlar bor.

Loyihada uchta rejim mavjud:

1. **Production:** Vercel functions + Supabase. Brauzer demo rejimi `--strict` build bilan bloklanadi.
2. **Lokal server:** `python scripts/server.py 8000` faqat development uchun. Parollar `data/users.json` ichida individual salt bilan PBKDF2-HMAC-SHA256 (600 000 iteratsiya) hash ko‘rinishida saqlanadi. Session token SHA-256 xeshi `data/sessions.json`da saqlanadi, brauzerga `HttpOnly; SameSite=Lax` cookie beriladi. Server `127.0.0.1`ga bind qilinadi va production hosting o‘rnini bosmaydi.
3. **Statik demo:** Supabase config va lokal API bo‘lmasa, demo hisoblar faqat shu brauzerning `localStorage`ida saqlanadi; bu haqiqiy autentifikatsiya emas.

### So‘rov oqimi va himoya
- Ro‘yxatdan o‘tish/kirish Supabase Auth orqali, lokal server rejimida esa `/api/auth/*` endpointlari orqali bajariladi.
- Protected API foydalanuvchini JWT yoki lokal sessiya orqali aniqlaydi. Supabase’dagi ruxsatlar RLS bilan, lokal API’dagi admin/user huquqlari serverda tekshiriladi.
- Foydalanuvchi faqat profilining ruxsat etilgan maydonlarini o‘zgartiradi; hissalar `pending` holatida yuboriladi va admin tasdiqlaydi yoki rad etadi.
- Parol tiklash Supabase email havolasi orqali ishlaydi; lokal rejimda SMTP yo‘q, demo rejimda tiklash mavjud emas.
- `SUPABASE_ANON_KEY` public client kalitidir; xavfsizlik RLS policy’larga tayanadi. `service_role` RLS’ni chetlab o‘tadi va maxfiy qolishi shart.
- Lokal parollar ochiq matnda saqlanmaydi. Admin token `data/.admin_token`da yoki `CORPUS_ADMIN_TOKEN` muhit o‘zgaruvchisida bo‘lishi kerak; uni log, brauzer kodi yoki repoga qo‘ymang.
- `data/users.json`, `data/sessions.json`, `data/.admin_token`, `data/pending.jsonl`, `data/rejected.jsonl` va `data/additions.jsonl` ommaviy berilmaydi va gitga kiritilmaydi.

### Supabase va production sozlash
1. Supabase’da yangi loyiha yarating. Yangi bazada SQL Editor orqali `supabase/schema.sql`ni ishga tushiring; mavjud v1 loyihada backup olib `supabase/migrations/20261211_production.sql`ni bajaring.
2. Email provider’ni yoqing, productionda email confirmation’ni qoldiring va **URL Configuration**ga sayt manzilini qo‘shing.
3. Settings → API’dan URL va `anon` kalitni oling. Vercel production env’da `SUPABASE_URL`, `SUPABASE_ANON_KEY` va faqat server uchun `SUPABASE_SERVICE_ROLE_KEY`ni sozlang.
4. Korpusni import qilish: `python scripts/import_to_supabase.py` (dry-run), so‘ng `--apply`. Import avval backup oladi va yozuvlarni `reviewed_by = null` bilan kiritadi; ular avtomatik tekshirilgan deb belgilanmaydi.
5. Birinchi adminni saytda ro‘yxatdan o‘tkazing, keyin ishonchli Supabase SQL Editor’dan: `update public.profiles set role = 'admin' where email = 'sizning@email.uz';` Keyingi adminlar saytdagi **Admin → Foydalanuvchilar** bo‘limidan rol tugmalari bilan tayinlanadi (o‘zingizni adminlikdan tushirib bo‘lmaydi, oxirgi admin ham himoyalangan).
6. Admin paneli: yuqori statistika tasmasi (kutilmoqda/tasdiqlangan/tekshirilgan/foydalanuvchilar, navbatda badge), tasdiqlash/rad etish/korpusdan olish/qayta tasdiqlash, juftlikni joyida tahrirlash (`PATCH /api/admin/pairs/:id`), foydalanuvchi rollarini boshqarish. Alohida havola: productionda **`/admin`** (masalan, `https://ozbek-xitoy-korpusi.vercel.app/admin` — avval kirish so‘raladi, keyin panel ochiladi), lokalda `http://localhost:<port>/admin`. Alohida `site/admin.html` token sahifasi faqat lokal server uchun tiklash vositasi (production buildga kirmaydi).
7. Deploy bo‘yicha to‘liq yo‘riqnoma [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)da; API shartnomasi [docs/API.md](docs/API.md)da.

Testlar: `npm test` (API, mock Supabase bilan) va `python -m unittest tests.test_import -v`.

## Holat

- **Korpus: 11 633 gap** — 1 633 HSK 1–3 darslik gapi (skaner qilingan kitoblardan OCR orqali ajratilgan, o‘zbekchasi AI tarjima, `checked=false`) + 10 000 eski AI sintetik gap (qo‘shimcha manba). Sohalar (`domain`) korpusdan olib tashlangan.
- HSK 1–3 so‘zlarining 2 190/2 194 tasi gapda qatnashadi; qolgan 4 ta (`称1`, `面1`, `面2`, `…极了`) ro‘yxatdagi raqamli/shablon yozuvlar.
- Ikki xil xitoycha gapga bir xil o‘zbekcha tarjima yozilgan 6 juftlik 2026-12-15 da tuzatildi; o‘zbekcha apostroflar (`‘`) bir xil ko‘rinishga keltirildi.
- Ovoz: **10 000/10 000 mp3** (jami ~155 MB).
- `data/corpus.csv`, `data/corpus.xlsx` va `site/data.json` (11 633 yozuv) yangilangan. Qayta qurish: `python scripts/build_book_corpus.py`, so‘ng `build_site.py` va `export_corpus.py`.

## Manba

So‘zlar ro‘yxati: HSK University (hskuniversity.com) nashri, CC BY 4.0,
GitHub: `ayman-ezz/hsk-3.0-word-list`.
Ro‘yxat Xitoy Xalq Respublikasi Ta’lim vazirligi standarti GF 0025-2021 ilovasidan olingan.
Eslatma: 2025-yilda chiqqan yangi imtihon dasturining (2026-yil iyuldan kuchda) daraja taqsimoti boshqacha — biz 2021 standartini asos qildik.
