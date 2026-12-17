// Applies the saved theme before first paint (external file: the site's CSP blocks inline scripts).
try {
  var t = localStorage.getItem("corpus_theme");
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
  else document.documentElement.dataset.theme = "dark"; // first visit: dark by default
} catch (e) {}
