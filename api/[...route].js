"use strict";
/** Single catch-all serverless function for ALL /api/* routes.
 *
 *  Why one function: Vercel's Hobby plan allows at most 12 serverless
 *  functions per deployment; this project has 18 endpoints. They are
 *  therefore consolidated here and dispatched by path to the handler
 *  modules in lib/handlers/ (which are not counted as functions).
 *  Public URLs are unchanged — see docs/API.md. */
const { handler, sendJson } = require("../lib/http");

const routes = {
  "/api/health": () => require("../lib/handlers/health"),
  "/api/stats": () => require("../lib/handlers/stats"),
  "/api/pairs": () => require("../lib/handlers/pairs"),
  "/api/my/contributions": () => require("../lib/handlers/contributions"),
  "/api/admin/pending": () => require("../lib/handlers/adminPending"),
  "/api/admin/pairs": () => require("../lib/handlers/adminPairs"),
  "/api/admin/users": () => require("../lib/handlers/adminUsers"),
  "/api/admin/stats": () => require("../lib/handlers/adminStats"),
  "/api/auth/me": () => require("../lib/handlers/authMe"),
  "/api/auth/profile": () => require("../lib/handlers/authProfile"),
  "/api/auth/password": () => require("../lib/handlers/authPassword"),
  "/api/auth/register": () => require("../lib/handlers/authRegister"),
  "/api/auth/login": () => require("../lib/handlers/authLogin"),
  "/api/auth/logout": () => require("../lib/handlers/authLogout"),
  "/api/auth/reset-request": () => require("../lib/handlers/authResetRequest"),
  "/api/favorites": () => require("../lib/handlers/favorites"),
  "/api/collections": () => require("../lib/handlers/collections"),
  "/api/reports": () => require("../lib/handlers/reports"),
  "/api/admin/reports": () => require("../lib/handlers/adminReports"),
  "/api/admin/quality": () => require("../lib/handlers/adminQuality"),
  "/api/word": () => require("../lib/handlers/wordPage"),
  "/api/sitemap": () => require("../lib/handlers/sitemap"),
  "/api/site-status": () => require("../lib/handlers/siteStatus"),
  "/api/auth/heartbeat": () => require("../lib/handlers/authHeartbeat"),
  "/api/admin/maintenance": () => require("../lib/handlers/adminMaintenance"),
  "/api/messages": () => require("../lib/handlers/userMessages"),
  "/api/admin/messages": () => require("../lib/handlers/adminMessages"),
  "/api/grammar/ask": () => require("../lib/handlers/grammarAsk"),
};

function pathnameOf(req) {
  // Multi-segment paths (/api/admin/stats, /api/auth/me, /api/pairs/1, …) are
  // rewritten by vercel.json to the single-segment catch-all function with
  // ?route=<rest> — Vercel's filesystem matcher only matches ONE segment
  // for this function in production (verified: /api/foo works, /api/foo/bar
  // is a platform 404). The route query param therefore carries the real
  // path and takes precedence over the rewritten URL pathname.
  const routeParam = req.query && req.query.route;
  if (routeParam) {
    const segs = Array.isArray(routeParam) ? routeParam : [routeParam];
    // Vercel's rewrite appends a trailing space to the substituted query
    // value ("admin/stats " — verified by echoing req.query in production);
    // without trimming, routes like /api/admin/stats never match.
    const joined = segs.join("/").trim().replace(/^\/+/, "");
    return ("/api/" + joined).replace(/\/+$/, "").trim() || "/";
  }

  let pathname = "/";
  try { pathname = new URL(req.url || "/", "http://localhost").pathname; } catch { /* keep default */ }
  // Vercel catch-all may rewrite req.url; fall back to the route param.
  if (pathname.startsWith("/api/[") || pathname === "/") {
    const r = req.query && req.query.route;
    const segs = Array.isArray(r) ? r : (r ? [r] : []);
    if (segs.length) pathname = "/api/" + segs.join("/");
  }
  pathname = pathname.replace(/\/+$/, "") || "/";
  // Public pretty URLs rewritten to /api/* arrive in this function with the
  // original path (or a catch-all segment like "sitemap.xml"); normalize them.
  if (pathname === "/sitemap.xml" || pathname === "/api/sitemap.xml") return "/api/sitemap";
  const sozMatch = /^\/(?:api\/)?soz\/(.+)$/.exec(pathname);
  if (sozMatch) {
    req.query = req.query || {};
    if (!req.query.word) req.query.word = sozMatch[1];
    return "/api/word";
  }
  return pathname;
}

async function dispatch(req, res) {
  const path = pathnameOf(req);
  req.query = req.query || {};

  let m = /^\/api\/admin\/pairs\/(\d+)$/.exec(path);
  if (m && req.method === "PATCH") {
    req.query.id = m[1];
    return require("../lib/handlers/adminEditPair")(req, res);
  }

  m = /^\/api\/admin\/users\/([^/]+)$/.exec(path);
  if (m && req.method === "PATCH") {
    req.query.id = m[1];
    return require("../lib/handlers/adminUserRole")(req, res);
  }

  m = /^\/api\/pairs\/(\d+)$/.exec(path);
  if (m) { req.query.id = m[1]; return require("../lib/handlers/pairById")(req, res); }

  m = /^\/api\/admin\/reports\/(\d+)$/.exec(path);
  if (m && req.method === "PATCH") {
    req.query.id = m[1];
    return require("../lib/handlers/adminReports")(req, res);
  }

  m = /^\/api\/admin\/pairs\/(\d+)\/(approve|reject)$/.exec(path);
  if (m) {
    req.query.id = m[1];
    return require(m[2] === "approve" ? "../lib/handlers/adminApprove" : "../lib/handlers/adminReject")(req, res);
  }

  const load = routes[path];
  if (load) return load()(req, res);

  sendJson(res, 404, { ok: false, error: "not found" });
}

module.exports = handler(["GET", "POST", "PATCH"], dispatch);
