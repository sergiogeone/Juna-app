// Serves the public client configuration from environment variables, so
// the repository never contains a specific Supabase project URL or key.
// The publishable key is safe in the browser: every table is protected
// by Row Level Security. The secret/service-role key never leaves the
// server and is not read here.
export default function handler(req, res) {
  const config = {
    supabaseUrl: (process.env.SUPABASE_URL || "").replace(/\/$/, ""),
    supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || "",
  };
  res.setHeader("Content-Type", "application/javascript; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(`window.JUNA_CONFIG = ${JSON.stringify(config)};`);
}
