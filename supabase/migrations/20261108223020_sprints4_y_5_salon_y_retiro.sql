-- Requiere el esquema del sprint 3.
begin;

alter table public.restaurant_tables
  add column occupied boolean not null default false,
  add column x integer,
  add column y integer,
  add constraint restaurant_tables_position_check check (
    (x is null and y is null)
    or (x is not null and y is not null and x between 0 and 1000 and y between 0 and 1000)
  );

alter table public.orders
  add column order_type text not null default 'table',
  add column pickup_reference text,
  alter column table_id drop not null,
  alter column table_name drop not null,
  add constraint orders_destination_check check (
    (order_type = 'table' and table_id is not null and table_name is not null and pickup_reference is null)
    or (order_type = 'pickup' and table_id is null and table_name is null
      and pickup_reference is not null and char_length(btrim(pickup_reference)) between 1 and 60)
  );

create index orders_table_id_idx on public.orders (table_id);
create index orders_active_created_at_idx on public.orders (created_at, id)
  where status in ('Pendiente', 'En preparación', 'Lista');

-- El esquema anterior solo permite inferir ocupación si queda una comanda activa.
update public.restaurant_tables t
set occupied = true
where active and exists (
  select 1 from public.orders o
  where o.table_id = t.id and o.status in ('Pendiente', 'En preparación', 'Lista')
);

create table public.floor_plan (
  singleton boolean primary key default true check (singleton),
  version integer not null default 0,
  walls jsonb not null default '[]'::jsonb check (jsonb_typeof(walls) = 'array')
);
alter table public.floor_plan enable row level security;
insert into public.floor_plan default values;
revoke all on public.floor_plan from public, anon, authenticated;
grant select on public.floor_plan to authenticated;
create policy "floor plan read by service staff" on public.floor_plan for select to authenticated
using (exists (select 1 from public.profiles where id = (select auth.uid()) and role in ('waiter', 'admin')));

-- Los meseros coordinan el salón y el retiro viendo las comandas activas.
-- Las RPC de entrega por porción y cancelación mantienen la autorización por autor.
drop policy "kitchen reads orders" on public.orders;
drop policy "waiters read own orders" on public.orders;
create policy "staff read permitted orders" on public.orders for select to authenticated
using (case (select role from public.profiles where id = (select auth.uid()))
  when 'waiter' then submitted_by = (select auth.uid()) or status in ('Pendiente', 'En preparación', 'Lista')
  when 'kitchen' then true
  when 'admin' then true
  else false
end);

drop policy "kitchen reads order items" on public.order_items;
drop policy "waiters read own order items" on public.order_items;
create policy "staff read permitted order items" on public.order_items for select to authenticated
using (
  (select role from public.profiles where id = (select auth.uid())) in ('kitchen', 'admin')
  or exists (select 1 from public.orders where id = order_items.order_id)
);

alter policy "read own profile" on public.profiles using (id = (select auth.uid()));
alter policy "staff read active tables" on public.restaurant_tables
using (active and exists (select 1 from public.profiles where id = (select auth.uid())));
alter policy "staff read available dishes" on public.dishes
using (available and exists (select 1 from public.profiles where id = (select auth.uid())));

create function public.get_floor_plan()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'version', f.version,
    'walls', f.walls,
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'x', t.x, 'y', t.y, 'occupied', t.occupied)
        order by t.name)
      from public.restaurant_tables t where t.active
    ), '[]'::jsonb)
  )
  from public.floor_plan f where f.singleton;
$$;

create function kds_private.create_table(p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  p_name := btrim(p_name);
  if p_name is null or char_length(p_name) not between 1 and 40 then
    raise exception using errcode = 'KD001', message = 'Escribe un nombre o número de hasta 40 caracteres';
  end if;

  update public.floor_plan set version = version + 1 where singleton;
  insert into public.restaurant_tables as t (name) values (p_name)
  on conflict (name) do update set active = true, x = null, y = null
    where not t.active and not t.occupied;
  if not found then
    raise exception using errcode = 'KD001', message = 'Ya existe una mesa con ese nombre';
  end if;
end;
$$;

create function kds_private.close_table(p_table_id uuid, p_retire boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_occupied boolean;
begin
  if p_retire is null or not exists (
    select 1 from public.profiles where id = auth.uid()
      and role = case when p_retire then 'admin' else 'waiter' end
  ) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  -- Los cambios del catálogo y del editor toman primero el bloqueo del croquis.
  if p_retire then
    update public.floor_plan set version = version + 1 where singleton;
  end if;
  -- El envío de mesa toma el mismo bloqueo antes de crear la comanda.
  select occupied into v_occupied from public.restaurant_tables
  where id = p_table_id and active for no key update;
  if not found then
    raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible';
  end if;
  if p_retire and v_occupied then
    raise exception using errcode = 'KD001', message = 'Libera la mesa antes de retirarla';
  end if;
  if exists (
    select 1 from public.orders
    where table_id = p_table_id and status in ('Pendiente', 'En preparación', 'Lista')
  ) then
    raise exception using errcode = 'KD001', message = 'Quedan comandas pendientes de preparar o entregar';
  end if;

  if p_retire then
    update public.restaurant_tables set active = false, x = null, y = null where id = p_table_id;
  else
    update public.restaurant_tables set occupied = false where id = p_table_id and occupied;
  end if;
end;
$$;

create function kds_private.save_floor_plan(p_version integer, p_walls jsonb, p_positions jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_updated integer;
  v_walls jsonb;
  v_walls_valid boolean;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if jsonb_typeof(p_walls) is distinct from 'array' or jsonb_typeof(p_positions) is distinct from 'array' then
    raise exception using errcode = 'KD001', message = 'Revisa los elementos del croquis';
  end if;
  if jsonb_array_length(p_walls) > 200 then
    raise exception using errcode = 'KD001', message = 'El croquis admite hasta 200 líneas';
  end if;
  select coalesce(jsonb_agg(to_jsonb(w) order by element.position), '[]'::jsonb),
    coalesce(bool_and((
      w.x1 between 0 and 1000 and w.y1 between 0 and 1000
      and w.x2 between 0 and 1000 and w.y2 between 0 and 1000
      and (w.x1 <> w.x2 or w.y1 <> w.y2)
    ) is true), true)
  into v_walls, v_walls_valid
  from jsonb_array_elements(p_walls) with ordinality as element(value, position)
  cross join lateral jsonb_to_record(element.value) as w(x1 integer, y1 integer, x2 integer, y2 integer);
  if not v_walls_valid then
    raise exception using errcode = 'KD001', message = 'Revisa las líneas del croquis';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_positions) as p(table_id uuid, x integer, y integer)
    where (p.table_id is not null and p.x between 0 and 1000 and p.y between 0 and 1000) is not true
  ) then
    raise exception using errcode = 'KD001', message = 'Revisa las posiciones de las mesas';
  end if;

  update public.floor_plan set walls = v_walls, version = version + 1
  where singleton and version = p_version;
  if not found then
    raise exception using errcode = 'KD001', message = 'El croquis cambió. Recarga la versión guardada antes de editar';
  end if;

  update public.restaurant_tables t set x = p.x, y = p.y
  from jsonb_to_recordset(p_positions) as p(table_id uuid, x integer, y integer)
  where t.id = p.table_id and t.active;
  get diagnostics v_updated = row_count;
  if v_updated <> jsonb_array_length(p_positions) then
    raise exception using errcode = 'KD001', message = 'Las mesas cambiaron. Recarga el croquis antes de editar';
  end if;
exception when invalid_parameter_value or invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode = 'KD001', message = 'Revisa los elementos del croquis';
end;
$$;

create function kds_private.submit_order(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
  v_order_id uuid;
  v_table_name text;
  v_item jsonb;
  v_dish_id uuid;
  v_dish_name text;
  v_quantity integer;
begin
  if not exists (
    select 1 from public.profiles where id = v_user_id
      and ((p_order_type = 'table' and role = 'waiter') or (p_order_type = 'pickup' and role = 'admin'))
  ) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if p_request_id is null then
    raise exception using errcode = 'KD001', message = 'Falta el identificador del intento';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':' || p_request_id::text, 0));
  select id into v_order_id from public.orders
  where submitted_by = v_user_id and request_id = p_request_id;
  if found then return v_order_id; end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;

  if p_order_type = 'table' then
    select name into v_table_name from public.restaurant_tables
    where id = p_table_id and active for no key update;
    if not found then
      raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible';
    end if;
    p_pickup_reference := null;
  else
    p_table_id := null;
    p_pickup_reference := btrim(p_pickup_reference);
    if p_pickup_reference is null or char_length(p_pickup_reference) not between 1 and 60 then
      raise exception using errcode = 'KD001', message = 'Escribe una referencia de retiro de hasta 60 caracteres';
    end if;
  end if;

  insert into public.orders(table_id, table_name, submitted_by, request_id, order_type, pickup_reference)
  values (p_table_id, v_table_name, v_user_id, p_request_id, p_order_type, p_pickup_reference)
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_dish_id := (v_item->>'dish_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    select name into v_dish_name from public.dishes
    where id = v_dish_id and available for share;
    if not found then
      raise exception using errcode = 'KD001', message = 'Un plato ya no está disponible';
    end if;
    if v_quantity is null or v_quantity < 1 then
      raise exception using errcode = 'KD001', message = 'Revisa las cantidades de los platos';
    end if;
    if v_item ? 'note' and jsonb_typeof(v_item->'note') not in ('null', 'string') then
      raise exception using errcode = 'KD001', message = 'Las indicaciones deben ser texto';
    end if;
    insert into public.order_items(order_id, dish_id, dish_name, quantity, note)
    values (v_order_id, v_dish_id, v_dish_name, v_quantity, nullif(btrim(v_item->>'note'), ''));
  end loop;

  if p_order_type = 'table' then
    update public.restaurant_tables set occupied = true where id = p_table_id and not occupied;
  end if;
  return v_order_id;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode = 'KD001', message = 'Revisa los platos y las cantidades';
end;
$$;

create or replace function public.find_submitted_order(p_request_id uuid)
returns uuid language plpgsql stable security invoker set search_path = '' as $$
declare
  v_user_id uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_user_id and role in ('waiter', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  return (select id from public.orders where submitted_by = v_user_id and request_id = p_request_id);
end;
$$;

create function kds_private.complete_pickup(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('waiter', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select status into v_status from public.orders
  where id = p_order_id and order_type = 'pickup' for update;
  if v_status = 'Entregada' then return; end if;
  if v_status is distinct from 'Lista' or exists (
    select 1 from public.order_items where order_id = p_order_id and ready_quantity < quantity
  ) then
    raise exception using errcode = 'KD001', message = 'Solo se pueden entregar pedidos para llevar que estén listos';
  end if;

  update public.order_items set delivered_quantity = quantity where order_id = p_order_id;
  update public.orders set status = 'Entregada' where id = p_order_id;
end;
$$;

create function public.create_table(p_name text)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.create_table(p_name);
$$;
create function public.retire_table(p_table_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.close_table(p_table_id, true);
$$;
create function public.release_table(p_table_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.close_table(p_table_id, false);
$$;
create function public.save_floor_plan(p_version integer, p_walls jsonb, p_positions jsonb)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.save_floor_plan(p_version, p_walls, p_positions);
$$;
create or replace function public.submit_order(p_request_id uuid, p_table_id uuid, p_items jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.submit_order(p_request_id, p_table_id, p_items, null, 'table');
$$;
create function public.submit_pickup_order(p_request_id uuid, p_pickup_reference text, p_items jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.submit_order(p_request_id, null, p_items, p_pickup_reference, 'pickup');
$$;
create function public.complete_pickup(p_order_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.complete_pickup(p_order_id);
$$;

revoke all on function
  public.get_floor_plan(), public.create_table(text), public.retire_table(uuid),
  public.release_table(uuid), public.save_floor_plan(integer, jsonb, jsonb),
  public.submit_order(uuid, uuid, jsonb), public.submit_pickup_order(uuid, text, jsonb),
  public.find_submitted_order(uuid), public.complete_pickup(uuid),
  kds_private.create_table(text), kds_private.close_table(uuid, boolean),
  kds_private.save_floor_plan(integer, jsonb, jsonb),
  kds_private.submit_order(uuid, uuid, jsonb, text, text), kds_private.complete_pickup(uuid)
from public, anon, authenticated;

grant execute on function
  public.get_floor_plan(), public.create_table(text), public.retire_table(uuid),
  public.release_table(uuid), public.save_floor_plan(integer, jsonb, jsonb),
  public.submit_order(uuid, uuid, jsonb), public.submit_pickup_order(uuid, text, jsonb),
  public.find_submitted_order(uuid), public.complete_pickup(uuid),
  kds_private.create_table(text), kds_private.close_table(uuid, boolean),
  kds_private.save_floor_plan(integer, jsonb, jsonb),
  kds_private.submit_order(uuid, uuid, jsonb, text, text), kds_private.complete_pickup(uuid)
to authenticated;

notify pgrst, 'reload schema';
commit;
