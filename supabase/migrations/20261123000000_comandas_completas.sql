-- Aplicar después de cerrar las comandas y visitas de prueba con la versión anterior.
begin;

lock table public.restaurant_tables, public.table_visits, public.table_bills, public.orders
  in access exclusive mode nowait;

do $$
begin
  if exists (select 1 from public.orders where status in ('Pendiente', 'En preparación', 'Lista'))
    or exists (select 1 from public.table_visits where closed_at is null)
    or exists (select 1 from public.restaurant_tables where occupied) then
    raise exception using errcode = 'KD001',
      message = 'Cierra las comandas y las visitas de prueba y libera las mesas antes de actualizar';
  end if;
end;
$$;

alter table public.orders add column version integer not null default 0 check (version >= 0);
alter table public.restaurant_tables
  add column zone text check (char_length(zone) between 1 and 60),
  add column capacity integer check (capacity between 1 and 32767);

-- Las entregas corregibles siguen visibles a otros meseros mientras la cuenta esté abierta.
alter policy "staff read permitted orders" on public.orders
using (case (select role from public.profiles where id = (select auth.uid()))
  when 'waiter' then submitted_by = (select auth.uid())
    or status in ('Pendiente', 'En preparación', 'Lista')
    or (status = 'Entregada' and order_type = 'table' and (
      completed_at >= now() - interval '10 minutes'
      or exists (select 1 from public.table_bills b where b.id = orders.bill_id and b.status = 'open')
    ))
  when 'kitchen' then true
  when 'admin' then true
  else false
end);

create table kds_private.order_transition_events (
  order_id uuid not null references public.orders(id),
  previous_version integer not null check (previous_version >= 0),
  actor_id uuid not null,
  action text not null check (action in ('start', 'ready', 'reopen', 'deliver', 'undo_delivery', 'cancel')),
  before_status text not null,
  after_status text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (order_id, previous_version)
);
alter table kds_private.order_transition_events enable row level security;
revoke all on kds_private.order_transition_events from public, anon, authenticated;

create function kds_private.transition_order(p_order_id uuid, p_action text, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor_id uuid := auth.uid();
  v_role text;
  v_order public.orders%rowtype;
  v_bill_status text;
  v_before text;
  v_after text;
begin
  select role into v_role from public.profiles where id = v_actor_id;
  if v_role is null then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if p_action is null or p_action not in ('start', 'ready', 'reopen', 'deliver', 'undo_delivery', 'cancel')
    or p_expected_version is null or p_expected_version < 0 then
    raise exception using errcode = 'KD001', message = 'La acción de comanda no es válida';
  end if;

  select * into v_order from public.orders where id = p_order_id;
  if not found then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está disponible';
  end if;

  if not (case p_action
    when 'start' then v_role = 'kitchen'
    when 'ready' then v_role in ('kitchen', 'admin')
    when 'reopen' then v_role in ('kitchen', 'admin')
    when 'deliver' then v_role = 'waiter' or (v_role = 'admin' and v_order.order_type = 'pickup')
    when 'undo_delivery' then v_role = 'waiter' and v_order.order_type = 'table'
    when 'cancel' then v_role in ('waiter', 'admin') and v_order.submitted_by is not distinct from v_actor_id
    else false
  end) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  -- Los envíos, las transiciones y el cobro toman primero la mesa y luego la cuenta.
  if v_order.table_id is not null then
    perform 1 from public.restaurant_tables where id = v_order.table_id for no key update;
  end if;
  if v_order.bill_id is not null then
    select status into v_bill_status from public.table_bills where id = v_order.bill_id for update;
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está disponible';
  end if;

  if v_order.version <> p_expected_version then
    -- Una respuesta perdida puede repetirse incluso si hubo una acción posterior.
    if not exists (select 1 from kds_private.order_transition_events
      where order_id = p_order_id and previous_version = p_expected_version
        and action = p_action and actor_id = v_actor_id) then
      raise exception using errcode = 'KD002', message = 'La comanda cambió. Revisa el estado actualizado';
    end if;
    return jsonb_build_object('id', v_order.id, 'status', v_order.status,
      'version', v_order.version, 'completed_at', v_order.completed_at);
  end if;

  if v_order.order_type = 'table' and v_bill_status is distinct from 'open' then
    raise exception using errcode = 'KD001', message = 'La comanda requiere una cuenta abierta';
  end if;

  v_before := v_order.status;
  v_after := case
    when p_action = 'start' and v_before = 'Pendiente' then 'En preparación'
    when p_action = 'ready' and v_before = 'En preparación' then 'Lista'
    when p_action = 'reopen' and v_before = 'Lista' then 'En preparación'
    when p_action = 'deliver' and v_before = 'Lista' then 'Entregada'
    when p_action = 'undo_delivery' and v_before = 'Entregada' then 'Lista'
    when p_action = 'cancel' and v_before in ('Pendiente', 'En preparación') then 'Cancelada'
  end;
  if v_after is null then
    raise exception using errcode = 'KD001', message = 'La acción no está disponible en el estado actual de la comanda';
  end if;

  -- Mantiene los contadores coherentes con el historial existente. La comanda controla la transición.
  if p_action in ('ready', 'reopen', 'deliver', 'undo_delivery') then
    update public.order_items set
      ready_quantity = case when p_action = 'reopen' then 0 else quantity end,
      delivered_quantity = case when p_action = 'deliver' then quantity else 0 end
    where order_id = p_order_id;
  end if;
  update public.orders set status = v_after, version = version + 1,
    completed_at = case when v_after = 'Entregada' then clock_timestamp() end,
    cancelled_at = case when v_after = 'Cancelada' then clock_timestamp() end
  where id = p_order_id returning * into v_order;

  insert into kds_private.order_transition_events(order_id, previous_version, actor_id, action, before_status, after_status)
  values (p_order_id, p_expected_version, v_actor_id, p_action, v_before, v_after);

  return jsonb_build_object('id', v_order.id, 'status', v_order.status,
    'version', v_order.version, 'completed_at', v_order.completed_at);
end;
$$;

create function kds_private.pay_and_release_table(p_bill_id uuid, p_visit_id uuid, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_table_id uuid;
  v_bill public.table_bills%rowtype;
  v_closed_at timestamptz;
  v_receipt jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select v.table_id into v_table_id
  from public.table_visits v join public.table_bills b on b.visit_id = v.id
  where b.id = p_bill_id and v.id = p_visit_id;
  if not found then
    raise exception using errcode = 'KD001', message = 'La cuenta no pertenece a esta visita';
  end if;
  perform 1 from public.restaurant_tables where id = v_table_id for no key update;
  select * into v_bill from public.table_bills where id = p_bill_id for update;
  select closed_at into v_closed_at from public.table_visits where id = p_visit_id for update;

  if v_bill.status = 'paid' and v_closed_at is not null then
    return jsonb_build_object('id', v_bill.id, 'total', v_bill.paid_total::text,
      'paid_at', v_bill.paid_at, 'visit_id', p_visit_id);
  end if;
  if v_closed_at is not null or v_bill.status <> 'open' then
    raise exception using errcode = 'KD001', message = 'La cuenta ya no está abierta';
  end if;

  v_receipt := kds_private.mark_bill_paid(p_bill_id, p_expected_version);
  perform kds_private.close_table_service(v_table_id, false);
  update public.table_visits set closed_at = clock_timestamp() where id = p_visit_id;
  return v_receipt || jsonb_build_object('visit_id', p_visit_id);
end;
$$;

create or replace function kds_private.submit_order(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text, p_last_released_at timestamptz
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor_id uuid := auth.uid();
  v_order_id uuid;
  v_visit_id uuid;
  v_bill_id uuid;
  v_billing_enabled boolean;
  v_released_at timestamptz;
begin
  if not exists (select 1 from public.profiles where id = v_actor_id
    and ((p_order_type = 'table' and role = 'waiter')
      or (p_order_type = 'pickup' and role in ('waiter', 'admin')))) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if p_request_id is null then
    raise exception using errcode = 'KD001', message = 'Falta el identificador del intento';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_actor_id::text || ':' || p_request_id::text, 0));
  select id into v_order_id from public.orders where submitted_by = v_actor_id and request_id = p_request_id;
  if found then return v_order_id; end if;

  if p_order_type = 'table' then
    select enabled into v_billing_enabled from kds_private.billing_settings where singleton for share;
    if not v_billing_enabled then
      raise exception using errcode = 'KD001', message = 'Activa las cuentas de mesa antes de enviar comandas al salón';
    end if;
    select last_released_at into v_released_at from public.restaurant_tables where id = p_table_id and active for no key update;
    if not found then
      raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible';
    end if;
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

  v_order_id := kds_private.submit_order_service(p_request_id, p_table_id, p_items, p_pickup_reference, p_order_type);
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

create or replace function kds_private.submit_order_service(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_table_name text;
  v_item jsonb;
  v_dish_id uuid;
  v_dish_name text;
  v_quantity integer;
begin
  -- La RPC de envío autentica el destino y toma los bloqueos antes de llamar a este auxiliar privado.
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;

  if p_order_type = 'table' then
    select name into v_table_name from public.restaurant_tables where id = p_table_id;
    p_pickup_reference := null;
  else
    p_table_id := null;
    p_pickup_reference := btrim(p_pickup_reference);
    if p_pickup_reference is null or char_length(p_pickup_reference) not between 1 and 60 then
      raise exception using errcode = 'KD001', message = 'Escribe una referencia de retiro de hasta 60 caracteres';
    end if;
  end if;

  insert into public.orders(table_id, table_name, submitted_by, request_id, order_type, pickup_reference)
  values (p_table_id, v_table_name, auth.uid(), p_request_id, p_order_type, p_pickup_reference)
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_dish_id := (v_item->>'dish_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    select name into v_dish_name from public.dishes where id = v_dish_id and available for share;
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

create or replace function kds_private.get_service_tables()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform kds_private.require_billing_staff();
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'name', t.name, 'zone', t.zone, 'capacity', t.capacity,
    'occupied', t.occupied, 'last_released_at', t.last_released_at,
    'visit_id', v.id, 'opened_at', v.opened_at, 'billing_enabled', s.enabled,
    'has_open_bill', exists (select 1 from public.table_bills b where b.visit_id = v.id and b.status = 'open'),
    'paid', v.id is not null and exists (select 1 from public.table_bills b where b.visit_id = v.id)
      and not exists (select 1 from public.table_bills b where b.visit_id = v.id and b.status = 'open'),
    'service_status', case
      when not t.occupied then 'free'
      when queue.has_ready then 'ready'
      when not queue.has_pending and queue.has_delivered then 'attended'
      else 'pending'
    end
  ) order by t.name), '[]'::jsonb)
  from public.restaurant_tables t cross join kds_private.billing_settings s
  left join public.table_visits v on v.table_id = t.id and v.closed_at is null
  left join lateral (
    select bool_or(o.status = 'Lista') as has_ready,
      bool_or(o.status in ('Pendiente', 'En preparación', 'Lista')) as has_pending,
      bool_or(o.status = 'Entregada') as has_delivered
    from public.table_bills b join public.orders o on o.bill_id = b.id where b.visit_id = v.id
  ) queue on true
  where t.active and s.singleton);
end;
$$;

create function kds_private.save_table_details(p_table_id uuid, p_name text, p_zone text, p_capacity integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_table_id uuid;
begin
  perform kds_private.require_billing_staff(true);
  p_name := btrim(p_name);
  p_zone := nullif(btrim(p_zone), '');
  if p_name is null or char_length(p_name) not between 1 and 40 then
    raise exception using errcode = 'KD001', message = 'Escribe un nombre o número de hasta 40 caracteres';
  end if;
  if char_length(p_zone) > 60 or p_capacity not between 1 and 32767 then
    raise exception using errcode = 'KD001', message = 'Revisa la zona y la capacidad de la mesa';
  end if;

  if p_table_id is null then
    perform kds_private.create_table(p_name);
    select id into v_table_id from public.restaurant_tables where name = p_name;
    update public.restaurant_tables set zone = p_zone, capacity = p_capacity where id = v_table_id;
    return v_table_id;
  end if;

  update public.floor_plan set version = version + 1 where singleton;
  update public.restaurant_tables set name = p_name, zone = p_zone, capacity = p_capacity
  where id = p_table_id and active and (not occupied or name = p_name)
  returning id into v_table_id;
  if not found then
    raise exception using errcode = 'KD001', message = 'La mesa no está disponible o está ocupada y necesita conservar su nombre';
  end if;
  return v_table_id;
exception when unique_violation then
  raise exception using errcode = 'KD001', message = 'Ya existe una mesa con ese nombre';
end;
$$;

-- Retirar una mesa conserva su validación de administrador. La liberación operativa pasa por el cobro.
create or replace function kds_private.close_table(p_table_id uuid, p_retire boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_retire is distinct from true then
    raise exception using errcode = '42501', message = 'Usa Cobrar y liberar para terminar la visita';
  end if;
  perform kds_private.close_table_service(p_table_id, true);
end;
$$;

create function public.transition_order(p_order_id uuid, p_action text, p_expected_version integer)
returns jsonb language sql security invoker set search_path = '' as $$
  select kds_private.transition_order(p_order_id, p_action, p_expected_version);
$$;
create function public.pay_and_release_table(p_bill_id uuid, p_visit_id uuid, p_expected_version integer)
returns jsonb language sql security invoker set search_path = '' as $$
  select kds_private.pay_and_release_table(p_bill_id, p_visit_id, p_expected_version);
$$;
create function public.save_table_details(p_table_id uuid, p_name text, p_zone text, p_capacity integer)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.save_table_details(p_table_id, p_name, p_zone, p_capacity);
$$;

revoke all on function
  public.transition_order(uuid, text, integer), kds_private.transition_order(uuid, text, integer),
  public.pay_and_release_table(uuid, uuid, integer), kds_private.pay_and_release_table(uuid, uuid, integer),
  public.save_table_details(uuid, text, text, integer), kds_private.save_table_details(uuid, text, text, integer),
  public.start_preparation(uuid), kds_private.start_preparation(uuid),
  public.mark_portion_ready(uuid, integer), kds_private.mark_portion_ready(uuid, integer),
  public.deliver_portion(uuid, integer), kds_private.deliver_portion(uuid, integer),
  public.undo_portion_ready(uuid, integer), kds_private.undo_portion_ready(uuid, integer),
  public.undo_deliver_portion(uuid, integer), kds_private.undo_deliver_portion(uuid, integer),
  public.cancel_order(uuid), kds_private.cancel_order(uuid),
  public.complete_pickup(uuid), kds_private.complete_pickup(uuid),
  public.mark_bill_paid(uuid, integer), kds_private.mark_bill_paid(uuid, integer),
  public.release_table(uuid), public.release_table(uuid, uuid), kds_private.release_table(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.transition_order(uuid, text, integer), kds_private.transition_order(uuid, text, integer),
  public.pay_and_release_table(uuid, uuid, integer), kds_private.pay_and_release_table(uuid, uuid, integer),
  public.save_table_details(uuid, text, text, integer), kds_private.save_table_details(uuid, text, text, integer)
to authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'restaurant_tables') then
    alter publication supabase_realtime add table public.restaurant_tables;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
