// Tests de la lógica de Google Calendar sin credenciales reales:
// mapeo por variantes, cifrado, state OAuth y plan de migración.
// Ejecutar: node tests/google-calendar.test.mjs
import assert from "node:assert";
import crypto from "node:crypto";
import {
  formToGoogleEvent, supabaseToGoogleEvent, googleToJunaEvent, planMigration,
  encryptToken, decryptToken, signState, verifyState, madridInstant, madridParts,
} from "../api/_google.js";

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log("✓", name); };

// 1. Un día sin hora = todo el día, fin exclusivo al día siguiente.
ok("todo el día sin hora", () => {
  const ev = formToGoogleEvent({ title: "San Esteban", kind: "importante", date: "2026-12-26" });
  assert.deepEqual(ev.start, { date: "2026-12-26" });
  assert.deepEqual(ev.end, { date: "2026-12-27" });
  assert.equal(ev.colorId, "11");
  assert.equal(ev.extendedProperties.private.junaKind, "importante");
});

// 2. Con hora: dateTime en Europe/Madrid y una hora de duración.
ok("con hora", () => {
  const ev = formToGoogleEvent({ title: "Doomsday", kind: "evento", date: "2026-12-18", time: "16:15" });
  assert.deepEqual(ev.start, { dateTime: "2026-12-18T16:15:00", timeZone: "Europe/Madrid" });
  assert.deepEqual(ev.end, { dateTime: "2026-12-18T17:15:00", timeZone: "Europe/Madrid" });
});

// 3. Varios días tipo Navidad 26 dic – 9 ene (todo el día, fin exclusivo).
ok("varios días Navidad", () => {
  const ev = formToGoogleEvent({ title: "Vacaciones de Navidad", kind: "viaje", date: "2026-12-26", end_date: "2027-01-09" });
  assert.deepEqual(ev.start, { date: "2026-12-26" });
  assert.deepEqual(ev.end, { date: "2027-01-10" });
  assert.equal(ev.colorId, "3");
  // Y de vuelta a Juna: último día incluido el 9 de enero.
  const back = googleToJunaEvent({ id: "g1", summary: ev.summary, start: ev.start, end: ev.end, extendedProperties: ev.extendedProperties });
  assert.equal(madridParts(back.starts_at).date, "2026-12-26");
  assert.equal(madridParts(back.ends_at).date, "2027-01-09");
  assert.equal(back.kind, "viaje");
});

// 4. Anual tipo Nochebuena: RRULE al crear; instancia expandida al listar.
ok("anual Nochebuena", () => {
  const ev = formToGoogleEvent({ title: "Nochebuena", kind: "importante", date: "2026-12-24", yearly: true });
  assert.deepEqual(ev.recurrence, ["RRULE:FREQ=YEARLY"]);
  assert.equal(ev.extendedProperties.private.junaYearly, "1");
  const instance = googleToJunaEvent({
    id: "g2_20271224", summary: "Nochebuena", recurringEventId: "g2",
    start: { date: "2027-12-24" }, end: { date: "2027-12-25" },
    extendedProperties: { private: { junaKind: "importante", junaYearly: "1" } },
  });
  assert.equal(madridParts(instance.starts_at).date, "2027-12-24");
  assert.equal(instance.yearly, false); // Google ya expandió; el frontend no re-expande
  assert.equal(instance.recurring, true);
});

// 5. Migración desde Supabase: mediodía = sin hora; con hora se conserva.
ok("migración desde Supabase", () => {
  const allDay = supabaseToGoogleEvent({ id: "e1", title: "Navidad", kind: "importante", starts_at: "2026-12-25T11:00:00Z", ends_at: null, location: "", yearly: true });
  assert.deepEqual(allDay.start, { date: "2026-12-25" });
  assert.equal(allDay.extendedProperties.private.junaId, "e1");
  const timed = supabaseToGoogleEvent({ id: "e2", title: "BBVA", kind: "evento", starts_at: "2026-12-15T07:30:00Z", ends_at: null, location: "BBVA", yearly: false });
  assert.deepEqual(timed.start, { dateTime: "2026-12-15T08:30:00", timeZone: "Europe/Madrid" });
  assert.equal(timed.location, "BBVA");
  const trip = supabaseToGoogleEvent({ id: "e3", title: "Vacaciones", kind: "viaje", starts_at: "2026-12-26T11:00:00Z", ends_at: "2027-01-09T11:00:00Z", location: "Pueblo", yearly: false });
  assert.deepEqual(trip.end, { date: "2027-01-10" });
});

// 6. Evento creado en Google sin junaKind: kind por defecto, hora y lugar.
ok("creado en Google", () => {
  const ev = googleToJunaEvent({
    id: "g9", summary: "Cena", location: "Casa Xavi",
    start: { dateTime: "2026-12-19T12:00:00+01:00" }, end: { dateTime: "2026-12-19T14:00:00+01:00" },
  });
  assert.equal(ev.kind, "evento");
  assert.equal(madridParts(ev.starts_at).time, "12:00");
  assert.equal(ev.location, "Casa Xavi");
  assert.equal(ev.recurring, false);
});

// 7. Horario de verano: mediodía de Madrid en julio es 10:00 UTC.
ok("zona horaria verano/invierno", () => {
  assert.equal(madridInstant("2026-07-15", "12:00"), "2026-07-15T10:00:00.000Z");
  assert.equal(madridInstant("2026-12-15", "12:00"), "2026-12-15T11:00:00.000Z");
});

// 8. Cifrado AES-GCM: ida y vuelta, y clave distinta no descifra.
ok("cifrado del refresh token", () => {
  const key = crypto.randomBytes(32);
  const enc = encryptToken("refresh-de-prueba", key);
  assert.ok(!enc.includes("refresh-de-prueba"));
  assert.equal(decryptToken(enc, key), "refresh-de-prueba");
  assert.throws(() => decryptToken(enc, crypto.randomBytes(32)));
});

// 9. State OAuth firmado: válido, manipulado y caducado.
ok("state OAuth", () => {
  const key = crypto.randomBytes(32);
  const state = signState({ uid: "u1", hid: "h1", exp: Date.now() + 600e3 }, key);
  assert.equal(verifyState(state, key).hid, "h1");
  assert.equal(verifyState(state.replace(/.$/, "x"), key), null);
  const old = signState({ uid: "u1", hid: "h1", exp: Date.now() - 1 }, key);
  assert.equal(verifyState(old, key), null);
});

// 10. Migración idempotente: solo faltan los que no están en Google.
ok("plan de migración idempotente", () => {
  const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(planMigration(rows, ["a", "c"]).map(r => r.id), ["b"]);
  assert.deepEqual(planMigration(rows, ["a", "b", "c"]), []);
  assert.equal(planMigration(rows, []).length, 3);
});

console.log(`\n${n} tests OK`);
