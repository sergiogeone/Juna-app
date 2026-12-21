// Callback OAuth de Google: crea el calendario compartido «Juna» en la
// cuenta de quien conecta, guarda la conexión y migra los eventos
// actuales de Supabase de forma idempotente (extendedProperties.junaId).
// Los eventos de Supabase NO se borran: quedan como copia de seguridad
// hasta confirmar que todo está en Google.
import {
  isConfigured, verifyState, exchangeCode, emailFromIdToken, encryptToken,
  getConnection, saveConnection, listSupabaseEvents, googleFetch,
  refreshTokenOf, supabaseToGoogleEvent, planMigration, TIME_ZONE,
} from "./_google.js";

function redirect(res, result, reason = "") {
  const q = reason ? `&reason=${encodeURIComponent(reason)}` : "";
  res.status(302).setHeader("Location", `/?google=${result}${q}`);
  res.end();
}

export default async function handler(req, res) {
  let stage = "inicio";
  try {
    if (!isConfigured()) return redirect(res, "error");
    const url = new URL(req.url, `https://${req.headers?.host || "localhost"}`);
    if (url.searchParams.get("error")) return redirect(res, "cancelled");
    const code = url.searchParams.get("code");
    const state = verifyState(url.searchParams.get("state"));
    if (!code || !state) return redirect(res, "error");

    stage = "token";
    const tokens = await exchangeCode(code);
    stage = "conexion";
    const existing = await getConnection(state.hid);
    const refreshToken = tokens.refresh_token
      || (existing ? refreshTokenOf(existing) : null);
    if (!refreshToken) return redirect(res, "error");

    let calendarId = existing?.calendar_id;
    if (!calendarId) {
      stage = "crear-calendario";
      const created = await googleFetch(refreshToken, "/calendars", {
        method: "POST",
        body: JSON.stringify({
          summary: "Juna",
          description: "Calendario compartido de Juna: la vida en casa, entre los dos.",
          timeZone: TIME_ZONE,
        }),
      });
      calendarId = created.id;
    }

    // Migración idempotente: qué junaId ya están en Google.
    const cal = encodeURIComponent(calendarId);
    const present = [];
    let pageToken = "";
    do {
      const q = new URLSearchParams({
        timeMin: "2020-01-01T00:00:00Z", timeMax: "2035-01-01T00:00:00Z",
        singleEvents: "false", maxResults: "2500",
        ...(pageToken ? { pageToken } : {}),
      });
      const page = await googleFetch(refreshToken, `/calendars/${cal}/events?${q}`);
      for (const e of page.items || []) {
        const junaId = e.extendedProperties?.private?.junaId;
        if (junaId) present.push(junaId);
      }
      pageToken = page.nextPageToken || "";
    } while (pageToken);

    stage = "migracion";
    const rows = await listSupabaseEvents(state.hid);
    for (const row of planMigration(rows, present)) {
      await googleFetch(refreshToken, `/calendars/${cal}/events`, {
        method: "POST", body: JSON.stringify(supabaseToGoogleEvent(row)),
      });
    }

    stage = "guardar";
    await saveConnection({
      household_id: state.hid,
      calendar_id: calendarId,
      refresh_token_encrypted: encryptToken(refreshToken),
      connected_by: state.uid,
      connected_email: emailFromIdToken(tokens.id_token) || existing?.connected_email || "",
      migrated_at: new Date().toISOString(),
    });
    return redirect(res, "connected");
  } catch (err) {
    // Diagnóstico sin secretos: etapa + código de error de Google/Supabase.
    const reason = [stage, err?.message || "error", err?.status || "", err?.detail || ""]
      .filter(Boolean).join("-").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    console.error("google-callback", reason);
    return redirect(res, "error", reason);
  }
}
