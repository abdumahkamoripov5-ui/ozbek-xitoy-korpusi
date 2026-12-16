// Word and worksheet pages need an account, like the rest of the site (same Supabase session).
// Without a session they return to the home page.
(function () {
  const url = window.SUPABASE_URL, key = window.SUPABASE_ANON_KEY;
  if (!url || !key || !window.supabase?.createClient) return;
  const client = window.supabase.createClient(url, key);
  client.auth.getSession().then(({ data }) => {
    if (!data?.session) location.replace("index.html");
  }).catch(() => {});
})();
