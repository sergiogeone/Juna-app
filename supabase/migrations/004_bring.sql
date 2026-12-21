-- Lista de Bring! elegida como lista de la compra de cada hogar.
-- Solo la lee/escribe el servidor (clave secreta); RLS sin políticas.
create table if not exists public.bring_settings (
  household_id uuid primary key references public.households(id) on delete cascade,
  list_uuid text not null,
  list_name text not null default '',
  updated_at timestamptz not null default now()
);
alter table public.bring_settings enable row level security;
