import assert from "node:assert/strict";
import handler from "../api/config.js";

function run() {
  const out = { headers: {}, status: null, body: "" };
  const res = {
    setHeader: (k, v) => { out.headers[k] = v; },
    status: (code) => { out.status = code; return res; },
    send: (body) => { out.body = body; },
  };
  handler({}, res);
  return out;
}

// Unconfigured: empty values, app shows its "not connected yet" banner.
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_PUBLISHABLE_KEY;
let out = run();
assert.equal(out.status, 200);
assert.match(out.headers["Content-Type"], /javascript/);
assert.equal(out.headers["Cache-Control"], "no-store");
assert.deepEqual(
  JSON.parse(out.body.replace("window.JUNA_CONFIG = ", "").replace(/;$/, "")),
  { supabaseUrl: "", supabasePublishableKey: "" },
);

// Configured: values come from the environment, trailing slash trimmed.
process.env.SUPABASE_URL = "https://example.supabase.co/";
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_example";
out = run();
assert.deepEqual(
  JSON.parse(out.body.replace("window.JUNA_CONFIG = ", "").replace(/;$/, "")),
  { supabaseUrl: "https://example.supabase.co", supabasePublishableKey: "sb_publishable_example" },
);

console.log("config tests OK");
