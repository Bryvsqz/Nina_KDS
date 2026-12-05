-- Aplicar después de categorías. Las cuentas quedan desactivadas hasta prepararlas en Editar menú.
begin;

alter table public.dishes add column price numeric(10,2)
  check (price >= 0 and price < 100000000);
alter table public.order_items add column unit_price numeric(10,2)
  check (unit_price >= 0 and unit_price < 100000000);

create table kds_private.billing_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into kds_private.billing_settings default values;
alter table kds_private.billing_settings enable row level security;
revoke all on kds_private.billing_settings from public, anon, authenticated;

create table public.table_visits (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.restaurant_tables(id),
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index table_visits_one_active_idx on public.table_visits(table_id) where closed_at is null;
create index table_visits_table_idx on public.table_visits(table_id);
create table public.table_bills (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.table_visits(id),
  status text not null default 'open' check (status in ('open', 'paid')),
  version integer not null default 0,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  paid_by uuid,
  paid_total numeric not null default 0 check (paid_total >= 0 and paid_total <> 'NaN'::numeric),
  check ((status = 'paid') = (paid_at is not null and paid_by is not null))
);
create unique index table_bills_one_open_idx on public.table_bills(visit_id) where status = 'open';
create index table_bills_visit_idx on public.table_bills(visit_id);
alter table public.orders add column bill_id uuid references public.table_bills(id),
  add constraint orders_bill_destination_check check (bill_id is null or order_type = 'table');
create index orders_bill_idx on public.orders(bill_id);

alter table public.table_visits enable row level security;
alter table public.table_bills enable row level security;
revoke all on public.table_visits, public.table_bills from public, anon, authenticated;
grant select on public.table_visits, public.table_bills to authenticated;
create policy "service reads visits" on public.table_visits for select to authenticated using (
  exists (select 1 from public.profiles where id = (select auth.uid()) and role in ('waiter', 'admin'))
);
create policy "service reads bills" on public.table_bills for select to authenticated using (
  exists (select 1 from public.profiles where id = (select auth.uid()) and role in ('waiter', 'admin'))
);

create function kds_private.require_billing_staff(p_admin_only boolean default false)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid()
    and (role = 'admin' or (not p_admin_only and role = 'waiter'))) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
end;
$$;

create function kds_private.get_billing_status()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform kds_private.require_billing_staff();
  return (select jsonb_build_object('enabled', s.enabled, 'unpriced_count',
    (select count(*) from public.dishes where available and price is null))
    from kds_private.billing_settings s where singleton);
end;
$$;

create function kds_private.enable_table_billing()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform kds_private.require_billing_staff(true);
  -- Drain catalogue writes before changing the rule enforced by its trigger.
  lock table public.dishes in share row exclusive mode;
  perform 1 from kds_private.billing_settings where singleton for update;
  if (select enabled from kds_private.billing_settings where singleton) then return; end if;
  -- Submissions take SHARE on settings, then the table lock, so activation cannot miss one.
  perform 1 from public.restaurant_tables order by id for no key update;
  if exists (select 1 from public.restaurant_tables where occupied)
    or exists (select 1 from public.orders where order_type = 'table'
      and status in ('Pendiente', 'En preparación', 'Lista')) then
    raise exception using errcode = 'KD001', message = 'Libera todas las mesas antes de activar las cuentas';
  end if;
  if exists (select 1 from public.dishes where available and price is null) then
    raise exception using errcode = 'KD001', message = 'Asigna un precio a todos los productos disponibles';
  end if;
  update kds_private.billing_settings set enabled = true where singleton;
end;
$$;

create function kds_private.check_menu_price()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.available and new.price is null
    and (select enabled from kds_private.billing_settings where singleton) then
    raise exception using errcode = 'KD001', message = 'Asigna un precio al producto antes de ofrecerlo';
  end if;
  return new;
end;
$$;
create trigger check_menu_price before insert or update on public.dishes
  for each row execute function kds_private.check_menu_price();

create function kds_private.save_menu_item(p_id uuid, p_name text, p_available boolean, p_category text, p_price numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform kds_private.require_billing_staff(true);
  if p_price is null or p_price < 0 or p_price >= 100000000 or scale(p_price) > 2 or p_available is null then
    raise exception using errcode = 'KD001', message = 'Escribe un precio desde 0 con hasta dos decimales';
  end if;
  -- Reuse name/category validation. Save availability with the price in the same transaction.
  v_id := kds_private.save_menu_item(p_id, p_name, false, p_category);
  update public.dishes set available = p_available, price = p_price where id = v_id;
  return v_id;
end;
$$;

-- Keep legacy submit signatures, including recovery of attempts whose response was lost.
alter function kds_private.submit_order(uuid, uuid, jsonb, text, text) rename to submit_order_service;
revoke all on function kds_private.submit_order_service(uuid, uuid, jsonb, text, text) from public, anon, authenticated;
create function kds_private.submit_order(p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text, p_last_released_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_visit_id uuid;
  v_bill_id uuid;
  v_enabled boolean;
  v_released_at timestamptz;
begin
  if not exists (select 1 from public.profiles where id = auth.uid()
    and ((p_order_type = 'table' and role = 'waiter') or (p_order_type = 'pickup' and role = 'admin'))) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if p_request_id is null then raise exception using errcode = 'KD001', message = 'Falta el identificador del intento'; end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':' || p_request_id::text, 0));
  select id into v_order_id from public.orders where submitted_by = auth.uid() and request_id = p_request_id;
  if found then return v_order_id; end if;

  if p_order_type = 'table' then
    select enabled into v_enabled from kds_private.billing_settings where singleton for share;
    select last_released_at into v_released_at from public.restaurant_tables where id = p_table_id and active for no key update;
    if not found then raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible'; end if;
    if v_enabled then
      if v_released_at is distinct from p_last_released_at then
        raise exception using errcode = 'KD002', message = 'La mesa fue liberada desde que la seleccionaste. Vuelve a seleccionar la mesa antes de enviar';
      end if;
      select id into v_visit_id from public.table_visits where table_id = p_table_id and closed_at is null;
      if not found then
        insert into public.table_visits(table_id) values (p_table_id) returning id into v_visit_id;
      end if;
      select id into v_bill_id from public.table_bills where visit_id = v_visit_id and status = 'open' for update;
      if not found then
        insert into public.table_bills(visit_id) values (v_visit_id) returning id into v_bill_id;
      end if;
    end if;
  end if;
  v_order_id := kds_private.submit_order_service(p_request_id, p_table_id, p_items, p_pickup_reference, p_order_type);
  -- submit_order_service holds catalogue SHARE locks until this transaction ends.
  update public.order_items i set unit_price = d.price from public.dishes d
    where i.order_id = v_order_id and d.id = i.dish_id;
  if v_bill_id is not null then
    if exists (select 1 from public.order_items where order_id = v_order_id and unit_price is null) then
      raise exception using errcode = 'KD001', message = 'Un producto no tiene precio. Pide al administrador que actualice el menú';
    end if;
    update public.orders set bill_id = v_bill_id where id = v_order_id;
  end if;
  return v_order_id;
end;
$$;

-- Older clients may still resolve confirmed attempts, but cannot start unanchored table orders.
create function kds_private.submit_order(p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if p_order_type = 'table' and (select enabled from kds_private.billing_settings where singleton) then
    if not exists(select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
      raise exception using errcode = '42501', message = 'Acceso denegado';
    end if;
    if not exists(select 1 from public.orders where submitted_by = auth.uid() and request_id = p_request_id) then
      raise exception using errcode = 'KD001', message = 'Actualiza la app antes de enviar nuevas comandas de mesa';
    end if;
  end if;
  return kds_private.submit_order(p_request_id, p_table_id, p_items, p_pickup_reference, p_order_type, null);
end;
$$;

-- All service mutations lock in the same order: table -> bill -> order -> item.
create function kds_private.lock_order_bill(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_table_id uuid; v_bill_id uuid; v_status text;
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role in ('waiter', 'kitchen', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  select table_id, bill_id into v_table_id, v_bill_id from public.orders where id = p_order_id;
  if v_table_id is not null then
    perform 1 from public.restaurant_tables where id = v_table_id for no key update;
  end if;
  if v_bill_id is not null then
    select status into v_status from public.table_bills where id = v_bill_id for update;
    if v_status = 'paid' then
      raise exception using errcode = 'KD001', message = 'La cuenta ya fue pagada y no admite cambios';
    end if;
  end if;
  perform 1 from public.orders where id = p_order_id for update;
end;
$$;

-- Wrap the tested portion rules instead of duplicating them. Old implementations lose EXECUTE.
do $$
declare v_name text; v_argument text;
begin
  foreach v_name in array array['mark_portion_ready', 'deliver_portion', 'undo_portion_ready', 'undo_deliver_portion'] loop
    v_argument := case when v_name in ('mark_portion_ready', 'undo_portion_ready') then 'p_expected_ready' else 'p_expected_delivered' end;
    execute format('alter function kds_private.%I(uuid, integer) rename to %I', v_name, v_name || '_service');
    execute format('revoke all on function kds_private.%I(uuid, integer) from public, anon, authenticated', v_name || '_service');
    execute format('create function kds_private.%I(p_item_id uuid, %I integer) returns void language plpgsql security definer set search_path = '''' as $body$
      begin
        perform kds_private.lock_order_bill((select order_id from public.order_items where id = p_item_id));
        perform kds_private.%I(p_item_id, %I);
      end; $body$', v_name, v_argument, v_name || '_service', v_argument);
  end loop;
end;
$$;
alter function kds_private.cancel_order(uuid) rename to cancel_order_service;
revoke all on function kds_private.cancel_order_service(uuid) from public, anon, authenticated;
create function kds_private.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform kds_private.lock_order_bill(p_order_id);
  perform kds_private.cancel_order_service(p_order_id);
end;
$$;
alter function public.start_preparation(uuid) set schema kds_private;
alter function kds_private.start_preparation(uuid) rename to start_preparation_service;
revoke all on function kds_private.start_preparation_service(uuid) from public, anon, authenticated;
create function kds_private.start_preparation(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform kds_private.lock_order_bill(p_order_id);
  perform kds_private.start_preparation_service(p_order_id);
end;
$$;

create function kds_private.bump_bill_version()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_bill_id uuid;
begin
  if tg_table_name = 'orders' then
    v_bill_id := new.bill_id;
  else
    select bill_id into v_bill_id from public.orders where id = new.order_id;
  end if;
  if v_bill_id is not null then
    update public.table_bills set version = version + 1 where id = v_bill_id and status = 'open';
    if not found then raise exception using errcode = 'KD001', message = 'La cuenta ya fue pagada y no admite cambios'; end if;
  end if;
  return new;
end;
$$;
create trigger orders_bill_version after insert or update on public.orders for each row execute function kds_private.bump_bill_version();
create trigger items_bill_version after insert or update on public.order_items for each row execute function kds_private.bump_bill_version();

create function kds_private.get_service_tables()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform kds_private.require_billing_staff();
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'name', t.name, 'occupied', t.occupied, 'last_released_at', t.last_released_at,
    'visit_id', v.id, 'billing_enabled', s.enabled,
    'has_open_bill', exists(select 1 from public.table_bills b where b.visit_id = v.id and b.status = 'open'),
    'paid', v.id is not null and exists(select 1 from public.table_bills b where b.visit_id = v.id)
      and not exists(select 1 from public.table_bills b where b.visit_id = v.id and b.status = 'open')
  ) order by t.name), '[]'::jsonb)
  from public.restaurant_tables t cross join kds_private.billing_settings s
  left join public.table_visits v on v.table_id = t.id and v.closed_at is null
  where t.active and s.singleton);
end;
$$;

create function kds_private.get_table_account(p_table_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform kds_private.require_billing_staff();
  -- One statement/snapshot includes orders regardless of the service queue's ten-minute window.
  with current_visit as (
    select id from public.table_visits where table_id = p_table_id and closed_at is null
  ), lines as (
    select o.bill_id, i.id, o.id as order_id, o.created_at, i.dish_name, i.note, i.unit_price,
      i.quantity as ordered_quantity, o.status = 'Cancelada' as cancelled,
      case when o.status = 'Cancelada' then i.delivered_quantity else i.quantity end as quantity
    from public.orders o join public.order_items i on i.order_id = o.id
    join public.table_bills b on b.id = o.bill_id join current_visit v on v.id = b.visit_id
  ), bills as (
    select b.*, coalesce((select sum(l.quantity * l.unit_price) from lines l where l.bill_id = b.id), 0) as total,
      exists(select 1 from public.orders o where o.bill_id = b.id and o.status in ('Pendiente', 'En preparación', 'Lista')) as has_pending,
      coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'order_id', l.order_id, 'dish_name', l.dish_name,
        'note', l.note, 'quantity', l.quantity, 'ordered_quantity', l.ordered_quantity, 'cancelled', l.cancelled,
        'unit_price', l.unit_price::text, 'subtotal', (l.quantity * l.unit_price)::text)
        order by l.created_at, l.order_id, l.id) from lines l where l.bill_id = b.id), '[]'::jsonb) as items
    from public.table_bills b join current_visit v on v.id = b.visit_id
  )
  select jsonb_build_object('table_id', t.id, 'table_name', t.name, 'enabled', s.enabled,
    'visit_id', (select id from current_visit),
    'total_due', coalesce((select sum(total) from bills where status = 'open'), 0)::text,
    'total_paid', coalesce((select sum(paid_total) from bills where status = 'paid'), 0)::text,
    'bills', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'status', b.status, 'version', b.version,
      'total', (case when b.status = 'paid' then b.paid_total else b.total end)::text,
      'paid_at', b.paid_at, 'paid_by', b.paid_by, 'has_pending', b.has_pending, 'items', b.items)
      order by b.created_at, b.id) from bills b), '[]'::jsonb)) into v_result
  from public.restaurant_tables t cross join kds_private.billing_settings s where t.id = p_table_id and t.active and s.singleton;
  if v_result is null then raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible'; end if;
  return v_result;
end;
$$;

create function kds_private.mark_bill_paid(p_bill_id uuid, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_bill public.table_bills%rowtype; v_table_id uuid; v_total numeric;
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  select v.table_id into v_table_id from public.table_bills b join public.table_visits v on v.id = b.visit_id where b.id = p_bill_id;
  perform 1 from public.restaurant_tables where id = v_table_id for no key update;
  select * into v_bill from public.table_bills where id = p_bill_id for update;
  if not found then raise exception using errcode = 'KD001', message = 'La cuenta ya no está disponible'; end if;
  -- A repeated request remains successful even after release or creation of an additional bill.
  if v_bill.status = 'paid' then return jsonb_build_object('id', v_bill.id, 'total', v_bill.paid_total::text, 'paid_at', v_bill.paid_at); end if;
  if p_expected_version is null or v_bill.version <> p_expected_version then
    raise exception using errcode = 'KD001', message = 'La cuenta cambió. Revisa el detalle actualizado antes de marcarla como pagada';
  end if;
  if exists(select 1 from public.orders where bill_id = p_bill_id and status in ('Pendiente', 'En preparación', 'Lista')) then
    raise exception using errcode = 'KD001', message = 'Termina de preparar y entregar las comandas antes de cobrar';
  end if;
  if exists(select 1 from public.table_visits where id = v_bill.visit_id and closed_at is not null)
    or not exists(select 1 from public.orders where bill_id = p_bill_id)
    or exists(select 1 from public.order_items i join public.orders o on o.id = i.order_id where o.bill_id = p_bill_id and i.unit_price is null) then
    raise exception using errcode = 'KD001', message = 'La cuenta no está disponible para el pago';
  end if;
  select coalesce(sum(i.unit_price * case when o.status = 'Cancelada' then i.delivered_quantity else i.quantity end), 0)
    into v_total from public.orders o join public.order_items i on i.order_id = o.id where o.bill_id = p_bill_id;
  update public.table_bills set status = 'paid', version = version + 1, paid_total = v_total, paid_by = auth.uid(), paid_at = now()
    where id = p_bill_id returning * into v_bill;
  return jsonb_build_object('id', v_bill.id, 'total', v_bill.paid_total::text, 'paid_at', v_bill.paid_at);
end;
$$;

alter function kds_private.close_table(uuid, boolean) rename to close_table_service;
revoke all on function kds_private.close_table_service(uuid, boolean) from public, anon, authenticated;
create function kds_private.close_table(p_table_id uuid, p_retire boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_enabled boolean;
begin
  select enabled into v_enabled from kds_private.billing_settings where singleton for share;
  if not p_retire and v_enabled then
    raise exception using errcode = 'KD001', message = 'Actualiza la app para liberar la mesa después de cerrar sus cuentas';
  end if;
  perform kds_private.close_table_service(p_table_id, p_retire);
end;
$$;
create function kds_private.release_table(p_table_id uuid, p_visit_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_visit public.table_visits%rowtype; v_enabled boolean;
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  select enabled into v_enabled from kds_private.billing_settings where singleton for share;
  if not v_enabled then
    perform kds_private.close_table_service(p_table_id, false); return;
  end if;
  perform 1 from public.restaurant_tables where id = p_table_id and active for no key update;
  select * into v_visit from public.table_visits where id = p_visit_id and table_id = p_table_id for update;
  if not found then raise exception using errcode = 'KD001', message = 'La visita cambió. Actualiza la mesa antes de liberarla'; end if;
  if v_visit.closed_at is not null then return; end if;
  if exists(select 1 from public.table_bills where visit_id = p_visit_id and status = 'open') then
    raise exception using errcode = 'KD001', message = 'Cierra todas las cuentas antes de liberar la mesa';
  end if;
  -- The legacy rule also verifies that no preparation or delivery remains.
  perform kds_private.close_table_service(p_table_id, false);
  update public.table_visits set closed_at = clock_timestamp() where id = p_visit_id;
end;
$$;

-- Explicit invoker endpoints; elevated implementations stay in the private schema.
create function public.get_billing_status() returns jsonb language sql security invoker set search_path = '' as $$ select kds_private.get_billing_status(); $$;
create function public.enable_table_billing() returns void language sql security invoker set search_path = '' as $$ select kds_private.enable_table_billing(); $$;
create function public.get_service_tables() returns jsonb language sql security invoker set search_path = '' as $$ select kds_private.get_service_tables(); $$;
create function public.get_table_account(p_table_id uuid) returns jsonb language sql security invoker set search_path = '' as $$ select kds_private.get_table_account(p_table_id); $$;
create function public.mark_bill_paid(p_bill_id uuid, p_expected_version integer) returns jsonb language sql security invoker set search_path = '' as $$ select kds_private.mark_bill_paid(p_bill_id, p_expected_version); $$;
create function public.release_table(p_table_id uuid, p_visit_id uuid) returns void language sql security invoker set search_path = '' as $$ select kds_private.release_table(p_table_id, p_visit_id); $$;
create function public.save_menu_item(p_id uuid, p_name text, p_available boolean, p_category text, p_price numeric) returns uuid language sql security invoker set search_path = '' as $$ select kds_private.save_menu_item(p_id, p_name, p_available, p_category, p_price); $$;
create function public.start_preparation(p_order_id uuid) returns void language sql security invoker set search_path = '' as $$ select kds_private.start_preparation(p_order_id); $$;
create function public.submit_order(p_request_id uuid, p_table_id uuid, p_items jsonb, p_last_released_at timestamptz)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.submit_order(p_request_id, p_table_id, p_items, null, 'table', p_last_released_at);
$$;

-- Default EXECUTE must never leave private helpers or old implementations callable.
do $$
declare v_function record;
begin
  for v_function in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'kds_private' loop
    execute format('revoke all on function %s from public, anon, authenticated', v_function.signature);
  end loop;
end;
$$;
grant execute on function kds_private.get_billing_status(), kds_private.enable_table_billing(),
  kds_private.get_service_tables(), kds_private.get_table_account(uuid), kds_private.mark_bill_paid(uuid, integer),
  kds_private.release_table(uuid, uuid), kds_private.save_menu_item(uuid, text, boolean, text, numeric),
  kds_private.submit_order(uuid, uuid, jsonb, text, text), kds_private.start_preparation(uuid),
  kds_private.submit_order(uuid, uuid, jsonb, text, text, timestamptz),
  kds_private.close_table(uuid, boolean), kds_private.create_table(text), kds_private.save_floor_plan(integer, jsonb, jsonb),
  kds_private.complete_pickup(uuid), kds_private.save_dish(uuid, text, boolean), kds_private.save_menu_item(uuid, text, boolean, text),
  kds_private.mark_portion_ready(uuid, integer), kds_private.deliver_portion(uuid, integer),
  kds_private.undo_portion_ready(uuid, integer), kds_private.undo_deliver_portion(uuid, integer), kds_private.cancel_order(uuid)
  to authenticated;
revoke all on function public.get_billing_status(), public.enable_table_billing(), public.get_service_tables(),
  public.get_table_account(uuid), public.mark_bill_paid(uuid, integer), public.release_table(uuid, uuid),
  public.save_menu_item(uuid, text, boolean, text, numeric), public.start_preparation(uuid),
  public.submit_order(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.get_billing_status(), public.enable_table_billing(), public.get_service_tables(),
  public.get_table_account(uuid), public.mark_bill_paid(uuid, integer), public.release_table(uuid, uuid),
  public.save_menu_item(uuid, text, boolean, text, numeric), public.start_preparation(uuid),
  public.submit_order(uuid, uuid, jsonb, timestamptz) to authenticated;

alter publication supabase_realtime add table public.table_visits, public.table_bills;
notify pgrst, 'reload schema';
commit;
