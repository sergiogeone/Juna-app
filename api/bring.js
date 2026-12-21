// Lista de la compra de Juna servida desde Bring!: la lista elegida en
// Perfil es la fuente única y lo que se cambia en Juna se ve en Bring!
// y al revés. Cada llamada exige el JWT de Supabase de un miembro del hogar.
import { authenticate } from "./_google.js";
import {
  bringConfigured, bringLogin, bringLists, bringItems, bringUpdate,
  getBringSetting, saveBringSetting,
} from "./_bring.js";

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  try {
    if (!bringConfigured()) return json(res, 200, { configured: false });
    const auth = await authenticate(req);
    if (!auth) return json(res, 401, { error: "unauthorized" });
    const url = new URL(req.url, `https://${req.headers?.host || "localhost"}`);
    const action = url.searchParams.get("action") || "status";
    const session = await bringLogin();
    const setting = await getBringSetting(auth.householdId);

    if (action === "status") {
      const lists = await bringLists(session);
      const selected = lists.find(l => l.uuid === setting?.list_uuid)
        || lists.find(l => l.uuid === session.defaultListUuid)
        || lists[0] || null;
      return json(res, 200, { configured: true, lists, selected });
    }

    if (action === "select" && req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const lists = await bringLists(session);
      const list = lists.find(l => l.uuid === body.listUuid);
      if (!list) return json(res, 400, { error: "unknown_list" });
      await saveBringSetting(auth.householdId, list.uuid, list.name);
      return json(res, 200, { configured: true, lists, selected: list });
    }

    const listUuid = setting?.list_uuid || session.defaultListUuid;
    if (!listUuid) return json(res, 200, { configured: true, selected: null, purchase: [], recently: [] });

    if (action === "items" && req.method === "GET") {
      const items = await bringItems(session, listUuid);
      return json(res, 200, { configured: true, ...items });
    }

    if (action === "items" && ["POST", "PATCH", "DELETE"].includes(req.method)) {
      const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const title = String(body.title || "").trim();
      if (!title) return json(res, 400, { error: "missing_title" });
      const operation = req.method === "POST" ? "TO_PURCHASE"
        : req.method === "PATCH" ? (body.done ? "TO_RECENTLY" : "TO_PURCHASE")
        : "REMOVE";
      await bringUpdate(session, listUuid,
        { id: body.id || "", title, quantity: String(body.quantity || "") }, operation);
      const items = await bringItems(session, listUuid);
      return json(res, 200, { configured: true, ...items });
    }

    return json(res, 404, { error: "unknown_action" });
  } catch (err) {
    console.error("bring", err?.message || "error", err?.status || "");
    return json(res, 502, { error: err?.message || "bring_error" });
  }
}
