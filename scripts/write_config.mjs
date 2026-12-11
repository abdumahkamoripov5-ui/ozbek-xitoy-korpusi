#!/usr/bin/env node
/** Write site/config.js from SUPABASE_URL / SUPABASE_ANON_KEY env vars.
 *  Used by the repo-root Vercel deployment (see vercel.json buildCommand).
 *  With --strict, missing/invalid vars fail the build instead of silently
 *  producing a demo-mode site (production auth would appear to "work" only
 *  in one browser). The anon key is public by design; data is protected by
 *  RLS. The service_role key is NEVER written here. */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const strict = process.argv.includes("--strict");
const url = (process.env.SUPABASE_URL || "").trim();
const key = (process.env.SUPABASE_ANON_KEY || "").trim();
const ok = /^https:\/\/[^\s]+$/.test(url) && key.length >= 20;

if (!ok && strict) {
  console.error("ERROR: SUPABASE_URL / SUPABASE_ANON_KEY Vercel project env da yo‘q yoki noto‘g‘ri. Production build to‘xtatildi (demo rejimga jim tushishning oldini olish). .env.example ga qarang.");
  process.exit(2);
}
if (!ok) console.warn("WARNING: Supabase env yo‘q — demo rejimda config yozilmoqda (faqat lokal sinov uchun).");

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
writeFileSync(join(root, "site", "config.js"),
  `window.SUPABASE_URL = ${JSON.stringify(ok ? url : "")};\nwindow.SUPABASE_ANON_KEY = ${JSON.stringify(ok ? key : "")};\n`);
console.log(ok ? "site/config.js: Supabase ulangan" : "site/config.js: demo rejim");
