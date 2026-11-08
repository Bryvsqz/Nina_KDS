-- Ejecutar una sola vez en un proyecto nuevo de Supabase.
create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('waiter', 'kitchen', 'admin'))
);
create table public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true
);
create table public.dishes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  available boolean not null default true
);
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.restaurant_tables(id),
  table_name text not null,
  status text not null default 'Pendiente' check (status = 'Pendiente'),
  created_at timestamptz not null default now()
);
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  dish_id uuid not null references public.dishes(id),
  dish_name text not null,
  quantity integer not null check (quantity > 0)
);

alter table public.profiles enable row level security;
alter table public.restaurant_tables enable row level security;
alter table public.dishes enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;

create policy "read own profile" on public.profiles for select to authenticated using (id = auth.uid());
create policy "staff read active tables" on public.restaurant_tables for select to authenticated using (active and exists (select 1 from public.profiles where id = auth.uid()));
create policy "staff read available dishes" on public.dishes for select to authenticated using (available and exists (select 1 from public.profiles where id = auth.uid()));
create policy "kitchen reads orders" on public.orders for select to authenticated using (exists (select 1 from public.profiles where id = auth.uid() and role in ('kitchen', 'admin')));
create policy "kitchen reads order items" on public.order_items for select to authenticated using (exists (select 1 from public.profiles where id = auth.uid() and role in ('kitchen', 'admin')));

-- Acceso explícito para proyectos que no exponen tablas automáticamente.
grant select on public.profiles, public.restaurant_tables, public.dishes, public.orders, public.order_items to authenticated;

create function public.create_order(p_table_id uuid, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_table_name text;
  v_order_id uuid;
  v_item jsonb;
  v_dish_name text;
  v_quantity integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception 'Acceso denegado';
  end if;
  select name into v_table_name from public.restaurant_tables where id = p_table_id and active;
  if v_table_name is null then raise exception 'Mesa no disponible'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Agrega al menos un plato';
  end if;
  insert into public.orders(table_id, table_name) values (p_table_id, v_table_name) returning id into v_order_id;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_quantity := (v_item->>'quantity')::integer;
    select name into v_dish_name from public.dishes where id = (v_item->>'dish_id')::uuid and available;
    if v_dish_name is null or v_quantity is null or v_quantity < 1 then
      raise exception 'Plato o cantidad no disponible';
    end if;
    insert into public.order_items(order_id, dish_id, dish_name, quantity)
      values (v_order_id, (v_item->>'dish_id')::uuid, v_dish_name, v_quantity);
  end loop;
  return v_order_id;
end;
$$;
revoke all on function public.create_order(uuid, jsonb) from public, anon;
grant execute on function public.create_order(uuid, jsonb) to authenticated;

insert into public.restaurant_tables(name, active) values ('Mesa 1', true), ('Mesa 4', true), ('Mesa inactiva', false);
insert into public.dishes(name, available) values ('Hamburguesa', true), ('Pollo a la plancha', true), ('Plato agotado', false);
alter publication supabase_realtime add table public.orders;
