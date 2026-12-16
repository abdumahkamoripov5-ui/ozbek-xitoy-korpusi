// Word and worksheet pages need an account, like the rest of the site (same Supabase session).
// Without a session they return to the home page. While the site is closed by the admin,
// only admins may open them; everyone else goes back to the home page (which shows the maintenance page).
(function () {
  const url = window.SUPABASE_URL, key = window.SUPABASE_ANON_KEY;
  if (!url || !key || !window.supabase?.createClient) return;
  const client = window.supabase.createClient(url, key);
  client.auth.getSession().then(async ({ data }) => {
    const session = data?.session;
    if (!session) { location.replace("index.html"); return; }
    const status = await fetch("/api/site-status").then(r => r.json()).catch(() => null);
    if (!status?.maintenance?.enabled) return;
    const me = await fetch("/api/auth/me", { headers: { Authorization: "Bearer " + session.access_token } })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (me?.profile?.role !== "admin") location.replace("index.html");
  }).catch(() => {});
})();
