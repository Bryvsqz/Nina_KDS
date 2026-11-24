-- Las cuentas forman parte del servicio y administración comparte las operaciones.
begin;

do $$
begin
  perform 1 from kds_private.billing_settings where singleton for update;
  if exists (
    select 1 from public.orders
    where order_type = 'table' and status in ('Pendiente', 'En preparación', 'Lista') and bill_id is null
  ) or exists (
    select 1 from public.restaurant_tables t where t.occupied
      and not exists (select 1 from public.table_visits v where v.table_id = t.id and v.closed_at is null)
  ) then
    raise exception using errcode = 'KD001', message = 'Cierra las visitas antiguas sin cuenta antes de actualizar';
  end if;
  update kds_private.billing_settings set enabled = true where singleton and not enabled;
end;
$$;

create or replace function kds_private.transition_order(p_order_id uuid, p_action text, p_expected_version integer)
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
    when 'start' then v_role in ('kitchen', 'admin')
    when 'ready' then v_role in ('kitchen', 'admin')
    when 'reopen' then v_role in ('kitchen', 'admin')
    when 'deliver' then v_role in ('waiter', 'admin')
    when 'undo_delivery' then v_role in ('waiter', 'admin') and v_order.order_type = 'table'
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

create or replace function kds_private.pay_and_release_table(p_bill_id uuid, p_visit_id uuid, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_table_id uuid;
  v_bill public.table_bills%rowtype;
  v_closed_at timestamptz;
  v_receipt jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('waiter', 'admin')) then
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

create or replace function kds_private.mark_bill_paid(p_bill_id uuid, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_bill public.table_bills%rowtype; v_table_id uuid; v_total numeric;
begin
  if not exists(select 1 from public.profiles where id = auth.uid() and role in ('waiter', 'admin')) then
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

create or replace function kds_private.close_table_service(p_table_id uuid, p_retire boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_occupied boolean;
begin
  if p_retire is null or not exists (
    select 1 from public.profiles where id = auth.uid()
      and (role = 'admin' or (not p_retire and role = 'waiter'))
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
    and p_order_type in ('table', 'pickup') and role in ('waiter', 'admin')) then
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

notify pgrst, 'reload schema';
commit;
