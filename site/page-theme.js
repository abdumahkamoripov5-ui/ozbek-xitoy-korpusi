// Applies the saved theme before first paint (external file: the site's CSP blocks inline scripts).
try {
  var t = localStorage.getItem("corpus_theme");
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
  else if (matchMedia("(prefers-color-scheme: dark)").matches) document.documentElement.dataset.theme = "dark";
} catch (e) {}
