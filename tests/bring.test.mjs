import assert from "node:assert";
import { bringConfigured, mapBringItems } from "../api/_bring.js";
import handler from "../api/bring.js";

assert.equal(bringConfigured({ email: "", password: "", supabaseSecret: "", supabaseUrl: "" }), false);
assert.equal(bringConfigured({ email: "a@b.c", password: "x", supabaseSecret: "y", supabaseUrl: "https://example.supabase.co" }), true);
console.log("✓ configurado solo con credenciales");

const items = mapBringItems({ items: {
  purchase: [{ uuid: "1", itemId: "Leche", specification: "2 bricks" }],
  recently: [{ uuid: "2", itemId: "Pan", specification: "" }],
}});
assert.deepEqual(items.purchase, [{ id: "1", title: "Leche", quantity: "2 bricks", done: false, bring: true }]);
assert.deepEqual(items.recently, [{ id: "2", title: "Pan", quantity: "", done: true, bring: true }]);
assert.deepEqual(mapBringItems(null), { purchase: [], recently: [] });
console.log("✓ mapeo compra/reciente");

// Sin variables de entorno, el handler responde no configurado sin tocar red.
delete process.env.BRING_EMAIL; delete process.env.BRING_PASSWORD;
let status, body;
const res = { status(c) { status = c; return this; }, setHeader() {}, end(b) { body = JSON.parse(b); } };
await handler({ url: "/api/bring?action=status", headers: {} }, res);
assert.equal(status, 200);
assert.deepEqual(body, { configured: false });
console.log("✓ sin configurar responde configured:false");
