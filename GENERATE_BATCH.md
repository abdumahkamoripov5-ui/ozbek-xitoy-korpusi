# Partiya generatsiya yo‘riqnomasi (subagentlar uchun)

Vazifa: berilgan `batch-XXX` uchun gaplar yozish. Boshqa fayllarni tahrirlama, skriptlarni ishga tushirma.

1. `data/plan-10000.csv` (utf-8-sig) dan `batch` berilgan qiymatga teng qatorlarni ol (odatda 114, oxirgi partiyada 86).
2. Har qatorga BITTA sodda, tabiiy soddalashtirilgan xitoycha gap yoz:
   - gap tarkibida maqsad so‘z (`word`) ANIQ substring sifatida bo‘lsin;
   - gap `domain` sohasiga mos bo‘lsin (kundalik, oila_shaxsiy, talim, ish_kasb, biznes_savdo, qurilish_texnika, sogliq, sayohat_transport, qishloq_xojaligi, madaniyat_jamiyat, ovqat_uy, tabiat_obhavo);
   - ko‘pi HSK 1–3 lug‘ati, jumlalar har xil, takrorlar bo‘lmasin, oxiri `。` yoki `？`;
   - uzunligi taxminan 6–20 belgi.
3. Har gapga aniq, tabiiy o‘zbekcha (lotin) tarjima yoz.
4. Natijani `data/fragments/batch-XXX.jsonl` ga yoz: har qator bitta JSON, kalitlar aynan
   `target_word_id, target_word, zh, uz, domain` — qiymatlar (domain ham) reja qatoridan olinadi.
5. O‘zingni tekshir: qatorlar soni = reja soni, hammasi valid JSON, har `zh` maqsad so‘zni o‘z ichiga oladi, takror `zh` yo‘q.
6. Faqat son va muammo bo‘lsa uning ro‘yxatini xabar qil.
