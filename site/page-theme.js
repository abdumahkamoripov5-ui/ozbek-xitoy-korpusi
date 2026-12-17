// Applies the saved theme before first paint (external file: the site's CSP blocks inline scripts).
// Always dark on open; the toggle still works during a visit.
document.documentElement.dataset.theme = "dark";
