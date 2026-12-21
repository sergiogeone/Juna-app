-- Conexión de Google Calendar por hogar (calendario compartido «Juna»).
-- Solo la lee/escribe el backend de Vercel con la clave secreta de
-- Supabase: RLS activado y sin políticas para clientes, así que ni la
-- clave publicable ni un usuario autenticado pueden ver el refresh token
-- (que además va cifrado con AES-GCM en refresh_token_encrypted).
create table if not exists public.google_calendar_connections (
  household_id uuid primary key references public.households(id) on delete cascade,
  calendar_id text not null,
  refresh_token_encrypted text not null,
  connected_by uuid not null,
  connected_email text not null default '',
  migrated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.google_calendar_connections enable row level security;

revoke all on public.google_calendar_connections from anon, authenticated;
grant all on public.google_calendar_connections to service_role;
