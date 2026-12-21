// Librería compartida de la integración de Juna con Google Calendar.
// Solo se ejecuta en el servidor (Vercel Functions): aquí viven los
// secretos de entorno y el refresh token de Google, que nunca llega al
// navegador. Sin las variables de entorno, todo responde «no configurado»
// y la app sigue funcionando con los eventos de Supabase como siempre.
import crypto from "node:crypto";

// Public deployment config comes from the environment, so the code can
// be published without pointing at one household's Supabase project or
// domain. SUPABASE_URL / APP_URL are set in the hosting panel.
export function supabaseUrl() {
  return (process.env.SUPABASE_URL || "").replace(/\/$/, "");
}
export function redirectUri() {
  const app = (process.env.APP_URL || "").replace(/\/$/, "");
  return app ? `${app}/api/google-callback` : "";
}
export const TIME_ZONE = "Europe/Madrid";
export const SCOPES = [
  "openid",
  "email",
  // Solo calendarios secundarios creados por la propia app (el «Juna»),
  // sin acceso a los calendarios personales del usuario.
  "https://www.googleapis.com/auth/calendar.app.created",
].join(" ");

export function env() {
  return {
    clientId: process.env.GOOGLE_CLIENT_ID || "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    supabaseSecret: process.env.SUPABASE_SECRET_KEY || "",
    supabaseUrl: supabaseUrl(),
    appUrl: (process.env.APP_URL || "").replace(/\/$/, ""),
  };
}
export function isConfigured(e = env()) {
  return Boolean(e.clientId && e.clientSecret && e.supabaseSecret && e.supabaseUrl && e.appUrl);
}

// ---------- Cifrado del refresh token y firma del state OAuth ----------
// La clave se deriva de los secretos de entorno: si se rotan,
// tendrá que volver a conectar Google desde Perfil (sin perder eventos).
function deriveKey(e = env()) {
  return crypto.createHash("sha256")
    .update(`juna-google:${e.clientSecret}:${e.supabaseSecret}`)
    .digest();
}
export function encryptToken(plain, key = deriveKey()) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(".");
}
export function decryptToken(enc, key = deriveKey()) {
  const [v, iv, tag, data] = String(enc).split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("token_format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
export function signState(payload, key = deriveKey()) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", key).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function verifyState(state, key = deriveKey(), now = Date.now()) {
  const [body, sig] = String(state || "").split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", key).update(body).digest("base64url");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (!payload.uid || !payload.hid || !payload.exp || payload.exp < now) return null;
    return payload;
  } catch { return null; }
}

// ---------- Fechas en Europe/Madrid ----------
const madridFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function madridParts(instant) {
  const p = {};
  for (const part of madridFmt.formatToParts(new Date(instant))) p[part.type] = part.value;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// Instante UTC que en Madrid es dateStr a timeStr (para guardar en la
// forma que ya usa el frontend: todo el día = mediodía de Madrid).
export function madridInstant(dateStr, timeStr = "12:00") {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  let utc = Date.UTC(y, m - 1, d, hh, mm);
  for (let i = 0; i < 2; i++) {
    const p = madridParts(utc);
    const asUtc = Date.UTC(...p.date.split("-").map((v, j) => j === 1 ? Number(v) - 1 : Number(v)),
      ...p.time.split(":").map(Number));
    utc += Date.UTC(y, m - 1, d, hh, mm) - asUtc;
  }
  return new Date(utc).toISOString();
}
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// ---------- Mapeo de eventos Juna <-> Google ----------
export const KIND_COLORS = { cumpleanos: "4", viaje: "3", guarderia: "6", importante: "11", evento: "7" };
export const KINDS = Object.keys(KIND_COLORS);

// Formulario de Juna {title,kind,date,end_date,time,location,yearly}
// -> recurso de evento de Google. Sin hora = todo el día (en Google el
// fin de un evento de todo el día es exclusivo: día siguiente).
export function formToGoogleEvent(f) {
  const kind = KINDS.includes(f.kind) ? f.kind : "evento";
  const ev = {
    summary: String(f.title || "").trim(),
    location: String(f.location || ""),
    colorId: KIND_COLORS[kind],
    extendedProperties: { private: { junaKind: kind, ...(f.junaId ? { junaId: String(f.junaId) } : {}), ...(f.yearly ? { junaYearly: "1" } : {}) } },
  };
  if (f.time) {
    ev.start = { dateTime: `${f.date}T${f.time}:00`, timeZone: TIME_ZONE };
    if (f.end_date && f.end_date > f.date) {
      ev.end = { dateTime: `${f.end_date}T${f.time}:00`, timeZone: TIME_ZONE };
    } else {
      // Una hora de duración por defecto, calculada como instante real.
      const end = new Date(new Date(madridInstant(f.date, f.time)).getTime() + 3600e3);
      const p = madridParts(end);
      ev.end = { dateTime: `${p.date}T${p.time}:00`, timeZone: TIME_ZONE };
    }
  } else {
    ev.start = { date: f.date };
    ev.end = { date: addDays(f.end_date && f.end_date > f.date ? f.end_date : f.date, 1) };
  }
  if (f.yearly) ev.recurrence = ["RRULE:FREQ=YEARLY"];
  return ev;
}

// Fila de Supabase (starts_at/ends_at con la convención mediodía = sin
// hora) -> formulario -> evento de Google, para la migración inicial.
export function supabaseToGoogleEvent(row) {
  const start = madridParts(row.starts_at);
  const end = row.ends_at ? madridParts(row.ends_at) : null;
  return formToGoogleEvent({
    title: row.title, kind: row.kind, date: start.date,
    end_date: end && end.date > start.date ? end.date : "",
    time: start.time === "12:00" ? "" : start.time,
    location: row.location || "", yearly: Boolean(row.yearly), junaId: row.id,
  });
}

// Evento de Google (instancia ya expandida si es recurrente) -> la misma
// forma que usa el frontend para los eventos de Supabase. yearly va a
// false a propósito: Google ya expandió la recurrencia y el frontend no
// debe volver a expandirla; recurring marca que se repite cada año.
export function googleToJunaEvent(ge) {
  const priv = ge.extendedProperties?.private || {};
  const kind = KINDS.includes(priv.junaKind) ? priv.junaKind : "evento";
  let starts_at, ends_at = null;
  if (ge.start?.date) {
    starts_at = madridInstant(ge.start.date, "12:00");
    if (ge.end?.date) {
      const lastDay = addDays(ge.end.date, -1);
      if (lastDay > ge.start.date) ends_at = madridInstant(lastDay, "12:00");
    }
  } else {
    starts_at = new Date(ge.start.dateTime).toISOString();
    if (ge.end?.dateTime) ends_at = new Date(ge.end.dateTime).toISOString();
  }
  return {
    id: ge.id, title: ge.summary || "(sin título)", kind,
    starts_at, ends_at, location: ge.location || "",
    yearly: false, recurring: Boolean(ge.recurringEventId || priv.junaYearly === "1" || ge.recurrence),
    google: true,
  };
}

// Qué eventos de Supabase faltan por migrar, según los junaId ya presentes
// en Google. Pura, para poder probarla sin credenciales.
export function planMigration(rows, existingJunaIds) {
  const have = new Set(existingJunaIds);
  return rows.filter(r => !have.has(String(r.id)));
}

// ---------- Supabase (clave secreta, solo servidor) ----------
async function supabaseFetch(path, options = {}) {
  const e = env();
  const res = await fetch(`${supabaseUrl()}${path}`, {
    ...options,
    headers: {
      apikey: e.supabaseSecret,
      Authorization: `Bearer ${e.supabaseSecret}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* respuesta no JSON */ }
  if (!res.ok) throw Object.assign(new Error("supabase_error"), { status: res.status, detail: data?.code || data?.message || "" });
  return data;
}
// Verifica el JWT de Supabase del navegador y que el usuario pertenece a
// un hogar. Devuelve {user, householdId} o null.
export async function authenticate(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const e = env();
  const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: e.supabaseSecret, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json();
  if (!user?.id) return null;
  const members = await supabaseFetch(
    `/rest/v1/household_members?select=household_id&user_id=eq.${encodeURIComponent(user.id)}`);
  if (!members?.length) return null;
  return { user, householdId: members[0].household_id };
}
export async function getConnection(householdId) {
  const rows = await supabaseFetch(
    `/rest/v1/google_calendar_connections?select=*&household_id=eq.${encodeURIComponent(householdId)}`);
  return rows?.[0] || null;
}
export async function saveConnection(row) {
  return supabaseFetch("/rest/v1/google_calendar_connections?on_conflict=household_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({ ...row, updated_at: new Date().toISOString() }),
  });
}
export async function listSupabaseEvents(householdId) {
  return supabaseFetch(
    `/rest/v1/events?select=*&household_id=eq.${encodeURIComponent(householdId)}&order=starts_at.asc`);
}

// ---------- Google OAuth y Calendar API ----------
export function oauthUrl(state) {
  const e = env();
  const q = new URLSearchParams({
    client_id: e.clientId, redirect_uri: redirectUri(), response_type: "code",
    scope: SCOPES, access_type: "offline", prompt: "consent", state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}
export async function exchangeCode(code) {
  const e = env();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: e.clientId, client_secret: e.clientSecret,
      redirect_uri: redirectUri(), grant_type: "authorization_code",
    }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error("google_token_error"), { status: res.status, detail: data?.error || "" });
  return data;
}
export function emailFromIdToken(idToken) {
  try {
    const payload = JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8"));
    return payload.email || "";
  } catch { return ""; }
}
async function accessToken(refreshToken) {
  const e = env();
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      refresh_token: refreshToken, client_id: e.clientId,
      client_secret: e.clientSecret, grant_type: "refresh_token",
    }),
  });
  if (!res.ok) { const d = await res.json().catch(() => null); throw Object.assign(new Error("google_disconnected"), { status: 409, detail: d?.error || "" }); }
  return (await res.json()).access_token;
}
export async function googleFetch(refreshToken, path, options = {}) {
  const token = await accessToken(refreshToken);
  const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error("google_api_error"), { status: res.status, detail: data?.error?.status || data?.error?.errors?.[0]?.reason || "" });
  return data;
}
export function refreshTokenOf(connection) {
  return decryptToken(connection.refresh_token_encrypted);
}
