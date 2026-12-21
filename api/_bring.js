// Integración con Bring! (API no oficial, la misma que usa su app web y
// la integración de Home Assistant). Solo servidor: las credenciales
// viven en variables de entorno de Vercel y nunca llegan al navegador.
import { supabaseUrl } from "./_google.js";

const API = "https://api.getbring.com/rest";
// Clave pública de la app de Bring! (la misma para todos los usuarios,
// viene en el código de la librería bring-api). No es un secreto personal.
const BRING_API_KEY = "cof4Nc6D8saplXjE3h3HXqHH8m7VU2i1Gs0g85Sp";

export function bringEnv() {
  return {
    email: process.env.BRING_EMAIL || "",
    password: process.env.BRING_PASSWORD || "",
    supabaseSecret: process.env.SUPABASE_SECRET_KEY || "",
    supabaseUrl: supabaseUrl(),
  };
}
export function bringConfigured(e = bringEnv()) {
  return Boolean(e.email && e.password && e.supabaseSecret && e.supabaseUrl);
}

function baseHeaders() {
  return {
    "X-BRING-API-KEY": BRING_API_KEY,
    "X-BRING-CLIENT": "android",
    "X-BRING-APPLICATION": "bring",
    "X-BRING-COUNTRY": "ES",
  };
}

export async function bringLogin(e = bringEnv()) {
  const res = await fetch(`${API}/v2/bringauth`, {
    method: "POST",
    headers: { ...baseHeaders(), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: e.email, password: e.password }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.access_token) {
    throw Object.assign(new Error("bring_auth_error"), { status: res.status });
  }
  return {
    uuid: data.uuid,
    defaultListUuid: data.bringListUUID || "",
    headers: {
      ...baseHeaders(),
      Authorization: `${data.token_type || "Bearer"} ${data.access_token}`,
      "X-BRING-USER-UUID": data.uuid,
      "X-BRING-PUBLIC-USER-UUID": data.publicUuid || "",
    },
  };
}

async function bringFetch(session, path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { ...session.headers, "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* sin JSON */ }
  if (!res.ok) throw Object.assign(new Error("bring_api_error"), { status: res.status });
  return data;
}

export async function bringLists(session) {
  const data = await bringFetch(session, `/bringusers/${session.uuid}/lists`);
  return (data?.lists || []).map(l => ({ uuid: l.listUuid, name: l.name }));
}

// Artículo de Bring! -> forma que usa el frontend de Juna.
export function mapBringItem(item, done) {
  return {
    id: item.uuid,
    title: item.itemId,
    quantity: item.specification || "",
    done: Boolean(done),
    bring: true,
  };
}
export function mapBringItems(data) {
  return {
    purchase: (data?.items?.purchase || []).map(i => mapBringItem(i, false)),
    recently: (data?.items?.recently || []).map(i => mapBringItem(i, true)),
  };
}

export async function bringItems(session, listUuid) {
  const data = await bringFetch(session, `/v2/bringlists/${encodeURIComponent(listUuid)}`);
  return mapBringItems(data);
}

// operation: TO_PURCHASE (añadir/reactivar), TO_RECENTLY (completar), REMOVE.
export async function bringUpdate(session, listUuid, item, operation) {
  const change = {
    accuracy: "0.0", altitude: "0.0", latitude: "0.0", longitude: "0.0",
    itemId: item.title,
    spec: item.quantity || "",
    operation,
  };
  if (item.id) change.uuid = item.id;
  await bringFetch(session, `/v2/bringlists/${encodeURIComponent(listUuid)}/items`, {
    method: "PUT",
    body: JSON.stringify({ changes: [change], sender: "" }),
  });
}

// ---------- Lista elegida por hogar (Supabase, solo servidor) ----------
async function supabaseFetch(path, options = {}) {
  const e = bringEnv();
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
  try { data = text ? JSON.parse(text) : null; } catch { /* sin JSON */ }
  if (!res.ok) throw Object.assign(new Error("supabase_error"), { status: res.status });
  return data;
}
export async function getBringSetting(householdId) {
  const rows = await supabaseFetch(
    `/rest/v1/bring_settings?select=*&household_id=eq.${encodeURIComponent(householdId)}`);
  return rows?.[0] || null;
}
export async function saveBringSetting(householdId, listUuid, listName) {
  return supabaseFetch("/rest/v1/bring_settings?on_conflict=household_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
    body: JSON.stringify({
      household_id: householdId, list_uuid: listUuid, list_name: listName,
      updated_at: new Date().toISOString(),
    }),
  });
}
