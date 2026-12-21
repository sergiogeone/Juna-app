-- Juna: esquema inicial con RLS. Solo los miembros de un hogar ven sus datos.
create extension if not exists pgcrypto;

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Nuestro hogar',
  invite_code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 8)),
  together_since date,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null unique,
  display_name text not null default '',
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  description text not null default '',
  icon text not null default '🌱',
  status text not null default 'active' check (status in ('active','done','archived')),
  due_date date,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  title text not null,
  notes text not null default '',
  assigned_user_id uuid,
  assigned_both boolean not null default false,
  priority text not null default 'normal' check (priority in ('baja','normal','alta')),
  due_date date,
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid,
  sort_order int not null default 0,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.lists (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  icon text not null default '🛒',
  kind text not null default 'general' check (kind in ('compra','general','peliculas','viaje','guarderia')),
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  quantity text not null default '',
  note text not null default '',
  url text not null default '',
  done boolean not null default false,
  sort_order int not null default 0,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  kind text not null default 'evento' check (kind in ('cumpleanos','evento','viaje','guarderia','importante')),
  starts_at timestamptz not null,
  ends_at timestamptz,
  all_day boolean not null default true,
  yearly boolean not null default false,
  location text not null default '',
  notes text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  category text not null default 'Planes' check (category in ('Viajes','Comida','Planes','Compras','Casa')),
  price numeric(12,2),
  url text not null default '',
  favorite boolean not null default false,
  done boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.savings_plans (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  target_amount numeric(12,2) not null default 0,
  target_date date,
  closed boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.savings_contributions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.savings_plans(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  amount numeric(12,2) not null,
  note text not null default '',
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists tasks_household_idx on public.tasks(household_id, done, due_date);
create index if not exists tasks_project_idx on public.tasks(project_id, sort_order);
create index if not exists list_items_list_idx on public.list_items(list_id, done, sort_order);
create index if not exists events_household_idx on public.events(household_id, starts_at);

-- Pertenencia al hogar (security definer para evitar recursión en RLS)
create or replace function public.is_household_member(hid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.household_members
    where household_id = hid and user_id = auth.uid()
  );
$$;

create or replace function public.my_household_id()
returns uuid language sql stable security definer set search_path = public as $$
  select household_id from public.household_members where user_id = auth.uid() limit 1;
$$;

-- Crear hogar (primera persona). Si ya tiene hogar, devuelve el suyo.
create or replace function public.create_household(p_display_name text, p_household_name text default 'Nuestro hogar')
returns public.households language plpgsql security definer set search_path = public as $$
declare
  h public.households;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select hh.* into h from public.households hh
    join public.household_members m on m.household_id = hh.id
    where m.user_id = auth.uid() limit 1;
  if found then return h; end if;
  insert into public.households(name, created_by)
    values (coalesce(nullif(trim(p_household_name), ''), 'Nuestro hogar'), auth.uid())
    returning * into h;
  insert into public.household_members(household_id, user_id, display_name, role)
    values (h.id, auth.uid(), coalesce(trim(p_display_name), ''), 'owner');
  -- Lista de la compra inicial para que el primer uso ya sea útil
  insert into public.lists(household_id, title, icon, kind, created_by)
    values (h.id, 'Lista de la compra', '🛒', 'compra', auth.uid());
  return h;
end;
$$;

-- Unirse con código de invitación (segunda persona). Máximo 2 miembros.
create or replace function public.join_household(p_code text, p_display_name text)
returns public.households language plpgsql security definer set search_path = public as $$
declare
  h public.households;
  n int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if exists (select 1 from public.household_members where user_id = auth.uid()) then
    select hh.* into h from public.households hh
      join public.household_members m on m.household_id = hh.id
      where m.user_id = auth.uid() limit 1;
    return h;
  end if;
  select * into h from public.households where invite_code = upper(trim(p_code)) limit 1;
  if not found then raise exception 'invalid_code'; end if;
  select count(*) into n from public.household_members where household_id = h.id;
  if n >= 2 then raise exception 'household_full'; end if;
  insert into public.household_members(household_id, user_id, display_name, role)
    values (h.id, auth.uid(), coalesce(trim(p_display_name), ''), 'member');
  return h;
end;
$$;

-- RLS en todas las tablas
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.projects enable row level security;
alter table public.tasks enable row level security;
alter table public.lists enable row level security;
alter table public.list_items enable row level security;
alter table public.events enable row level security;
alter table public.wishes enable row level security;
alter table public.savings_plans enable row level security;
alter table public.savings_contributions enable row level security;

drop policy if exists households_select on public.households;
create policy households_select on public.households for select to authenticated
  using (public.is_household_member(id));
drop policy if exists households_update on public.households;
create policy households_update on public.households for update to authenticated
  using (public.is_household_member(id)) with check (public.is_household_member(id));

drop policy if exists members_select on public.household_members;
create policy members_select on public.household_members for select to authenticated
  using (public.is_household_member(household_id));
drop policy if exists members_update_own on public.household_members;
create policy members_update_own on public.household_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Políticas de hogar para el resto de tablas
do $$
declare t text;
begin
  foreach t in array array['projects','tasks','lists','list_items','events','wishes','savings_plans','savings_contributions'] loop
    execute format('drop policy if exists %I on public.%I', t || '_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id))',
      t || '_all', t);
  end loop;
end;
$$;

grant usage on schema public to authenticated;
grant select, update on public.households to authenticated;
grant select, update on public.household_members to authenticated;
grant select, insert, update, delete on public.projects, public.tasks, public.lists,
  public.list_items, public.events, public.wishes, public.savings_plans,
  public.savings_contributions to authenticated;
revoke all on all tables in schema public from anon;
grant execute on function public.is_household_member(uuid) to authenticated;
grant execute on function public.my_household_id() to authenticated;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;
