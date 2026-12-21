-- Foto de perfil de cada miembro (imagen reducida en el cliente, data URL).
-- La protege la misma RLS de household_members: solo el hogar la ve y
-- cada persona solo actualiza su propia fila.
alter table public.household_members
  add column if not exists avatar_url text not null default '';
