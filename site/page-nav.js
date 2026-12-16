// Menu buttons and theme toggle for the word and worksheet pages (external file for the CSP).
document.querySelectorAll(".tabs button[data-href]").forEach(b => b.addEventListener("click", () => { location.href = b.dataset.href; }));
// Qidiruv and Bosh sahifa: back to the last search (home if none was saved).
document.querySelectorAll(".tabs button[data-back]").forEach(b => b.addEventListener("click", () => {
  let last = null;
  try { last = sessionStorage.getItem("corpus_last_search"); } catch (e) {}
  location.href = "index.html" + (last || "?tab=search");
}));
const tt = document.getElementById("themeToggle");
if (tt) tt.addEventListener("click", () => {
  const mode = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = mode;
  try { localStorage.setItem("corpus_theme", mode); } catch (e) {}
});
