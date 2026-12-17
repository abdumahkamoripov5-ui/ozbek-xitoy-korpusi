"use strict";
/** POST /api/grammar/ask {question} — a signed-in user asks about Chinese grammar.
 *  The Gemini API key lives only in the server environment (GEMINI_API_KEY); it is
 *  sent in a request header, never to the browser or the logs. */
const { handler, sendJson, readJsonBody, ApiError } = require("../http");
const { requireUser } = require("../supabase");

// Cheapest fast model by default; override with the GEMINI_MODEL environment variable.
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
const REFUSAL = "Kechirasiz, men faqat korpusimiz (o‘zbek–xitoy parallel korpusi, uning so‘zlari, gaplari, pinyin va grammatikasi) haqidagi savollarga javob bera olaman.";
const SYSTEM = [
  "Siz o‘zbek–xitoy parallel korpusi saytining yordamchisisiz. Foydalanuvchilar o‘zbek tilida gapiradi.",
  "FAQAT quyidagi mavzularda javob bering: korpusdagi gaplar, so‘zlar va iboralar; ularning pinyini va o‘zbekcha tarjimasi; HSK darajalari, darslar va grammatik qoidalar (korpusdagi misollar asosida); saytdan foydalanish; korpus so‘zlari va grammatikasi bilan gap tuzish, ularni tekshirish va mashq (tarjima, to‘ldirish, gapni tuzatish) berish.",
  "Boshqa barcha savollarga (umumiy bilim, dasturlash, siyosat, boshqa tillar, shaxsiy masalalar va h.k.) javob bermang. Ularga faqat shunday deb javob bering: " + JSON.stringify(REFUSAL),
  "Savol iyeroglifda, pinyinda yoki o‘zbekcha yozilgan bo‘lishi mumkin: uni tushuning va o‘zbek tilida javob bering. Javobni qisqa va aniq yozing: avval qoida, keyin 2-3 ta misol (xitoycha, pinyin, o‘zbekcha tarjima).",
  "Agar savol noaniq bo‘lsa, bitta aniqlashtiruvchi savol bering.",
].join("\n");

module.exports = handler(["POST"], async (req, res) => {
  await requireUser(req);
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ApiError(503, "AI yordamchi hozircha sozlanmagan");
  const body = await readJsonBody(req);
  const question = String((body && body.question) || "").trim();
  if (question.length < 3) throw new ApiError(400, "Savol kamida 3 belgidan iborat bo‘lsin");
  if (question.length > 500) throw new ApiError(400, "Savol 500 belgidan oshmasin");

  // Optional recent conversation (max 6 turns) so follow-up questions make sense.
  const history = Array.isArray(body.history) ? body.history.slice(-4) : [];
  const contents = [];
  const transcript = [];
  for (const h of history) {
    const text = String((h && h.text) || "").trim().slice(0, 800);
    if (!text) continue;
    const role = h.role === "model" ? "model" : "user";
    contents.push({ role, parts: [{ text }] });
    transcript.push(`${role === "model" ? "Yordamchi" : "Foydalanuvchi"}: ${text}`);
  }
  contents.push({ role: "user", parts: [{ text: question }] });
  // Two key types: "AIza..." keys use generateContent; "AQ..." keys use the interactions endpoint.
  const useInteractions = key.startsWith("AQ.");
  const fullText = [SYSTEM, ...transcript, `Foydalanuvchi: ${question}`].join("\n\n");
  let r;
  try {
    if (useInteractions) {
      r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ model: MODEL, input: fullText }),
        signal: AbortSignal.timeout(25000),
      });
    } else {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents,
          generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
        }),
        signal: AbortSignal.timeout(25000),
      });
    }
  } catch {
    throw new ApiError(502, "AI javob bermadi, keyinroq urinib ko‘ring");
  }
  if (!r.ok) {
    // Key problems (rejected or forbidden) are a configuration issue, not a temporary outage.
    console.error("gemini http", r.status, useInteractions ? "interactions" : "generateContent");
    if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 404) {
      throw new ApiError(503, "AI kaliti yoki modeli noto‘g‘ri sozlangan. Administratorga xabar bering.");
    }
    throw new ApiError(502, "AI javob bermadi, keyinroq urinib ko‘ring");
  }
  const data = await r.json().catch(() => ({}));
  let answer = "";
  if (useInteractions) {
    // Interactions responses: collect the text parts of the outputs.
    const outs = Array.isArray(data.outputs) ? data.outputs : [];
    answer = outs.map(o => (o.type === "text" && o.text) ? o.text
      : (Array.isArray(o.content) ? o.content.map(c => c.text || "").join("") : "")).join("").trim();
  } else {
    answer = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
  }
  if (!answer) throw new ApiError(502, "AI bo‘sh javob qaytardi, savolni boshqacha yozib ko‘ring");
  sendJson(res, 200, { ok: true, answer });
}, { rateLimit: { bucket: "grammar-ai", limit: 12 } });
