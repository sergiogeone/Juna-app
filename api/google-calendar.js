// API de Google Calendar para Juna: estado, URL de conexión y CRUD de
// eventos del calendario compartido «Juna». Cada llamada (salvo el estado
// sin configurar) exige el JWT de Supabase de un miembro del hogar.
import crypto from "node:crypto";
import {
  isConfigured, authenticate, getConnection, oauthUrl, signState,
  googleFetch, refreshTokenOf, formToGoogleEvent, googleToJunaEvent,
} from "./_google.js";

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, `https://${req.headers?.host || "localhost"}`);
    const action = url.searchParams.get("action") || "status";

    if (!isConfigured()) {
      // Sin variables de entorno en Vercel: la app sigue con Supabase.
      return json(res, 200, { configured: false, connected: false });
    }
    const auth = await authenticate(req);
    if (!auth) return json(res, 401, { error: "unauthorized" });
    const connection = await getConnection(auth.householdId);

    if (action === "status") {
      return json(res, 200, {
        configured: true,
        connected: Boolean(connection),
        calendarName: connection ? "Juna" : null,
        connectedEmail: connection?.connected_email || null,
        migratedAt: connection?.migrated_at || null,
      });
    }
    if (action === "connect-url") {
      const state = signState({
        uid: auth.user.id, hid: auth.householdId,
        exp: Date.now() + 10 * 60e3, nonce: crypto.randomBytes(8).toString("base64url"),
      });
      return json(res, 200, { url: oauthUrl(state) });
    }
    if (!connection) return json(res, 409, { error: "not_connected" });
    const refresh = refreshTokenOf(connection);
    const cal = encodeURIComponent(connection.calendar_id);

    if (action === "events" && req.method === "GET") {
      const from = url.searchParams.get("from"), to = url.searchParams.get("to");
      if (!from || !to || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) {
        return json(res, 400, { error: "bad_range" });
      }
      const items = [];
      let pageToken = "";
      do {
        const q = new URLSearchParams({
          timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(),
          singleEvents: "true", orderBy: "startTime", maxResults: "2500",
          ...(pageToken ? { pageToken } : {}),
        });
        const page = await googleFetch(refresh, `/calendars/${cal}/events?${q}`);
        items.push(...(page.items || []));
        pageToken = page.nextPageToken || "";
      } while (pageToken);
      return json(res, 200, { events: items.filter(e => e.status !== "cancelled").map(googleToJunaEvent) });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (action === "events" && req.method === "POST") {
      if (!body.title || !body.date) return json(res, 400, { error: "bad_event" });
      const created = await googleFetch(refresh, `/calendars/${cal}/events`, {
        method: "POST", body: JSON.stringify(formToGoogleEvent(body)),
      });
      return json(res, 201, { event: googleToJunaEvent(created) });
    }
    if (action === "events" && req.method === "PATCH") {
      const id = url.searchParams.get("id");
      if (!id || !body.title || !body.date) return json(res, 400, { error: "bad_event" });
      // Conservar el junaId original si el evento venía migrado de Supabase.
      const existing = await googleFetch(refresh, `/calendars/${cal}/events/${encodeURIComponent(id)}`);
      const patch = formToGoogleEvent({ ...body, junaId: existing.extendedProperties?.private?.junaId });
      // Editar una ocurrencia de una serie anual edita solo esa ocurrencia:
      // no se toca la recurrencia de la serie desde aquí.
      if (existing.recurringEventId) delete patch.recurrence;
      const updated = await googleFetch(refresh, `/calendars/${cal}/events/${encodeURIComponent(id)}`, {
        method: "PATCH", body: JSON.stringify(patch),
      });
      return json(res, 200, { event: googleToJunaEvent(updated) });
    }
    if (action === "events" && req.method === "DELETE") {
      const id = url.searchParams.get("id");
      if (!id) return json(res, 400, { error: "bad_event" });
      await googleFetch(refresh, `/calendars/${cal}/events/${encodeURIComponent(id)}`, { method: "DELETE" });
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: "unknown_action" });
  } catch (err) {
    const status = err.status === 409 ? 409 : 500;
    return json(res, status, { error: err.message === "google_disconnected" ? "google_disconnected" : "server_error" });
  }
}
