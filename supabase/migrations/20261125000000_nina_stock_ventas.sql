begin;

alter table public.dishes
  add column stock_quantity integer check (stock_quantity >= 0),
  add column stock_version integer not null default 0;
alter table public.orders
  add column note text,
  add column pickup_tracks_payment boolean not null default false,
  add column pickup_paid_at timestamptz,
  add column pickup_paid_total numeric check (pickup_paid_total >= 0),
  add column pickup_paid_by uuid,
  add constraint pickup_payment_valid check (
    (not pickup_tracks_payment or order_type = 'pickup')
    and (pickup_paid_at is null) = (pickup_paid_total is null and pickup_paid_by is null)
    and (pickup_paid_at is null or (pickup_tracks_payment and pickup_paid_total is not null and pickup_paid_by is not null))
  );

-- Los retiros previamente entregados tienen un historial de pago desconocido.
update public.orders set pickup_tracks_payment = true
where order_type = 'pickup' and status in ('Pendiente', 'En preparación', 'Lista');

create table kds_private.stock_movements (
  id bigint generated always as identity primary key,
  dish_id uuid not null references public.dishes(id),
  order_id uuid references public.orders(id),
  actor_id uuid not null,
  occurred_at timestamptz not null default clock_timestamp(),
  kind text not null check (kind in ('adjustment', 'submission', 'cancellation')),
  previous_quantity integer,
  new_quantity integer,
  reason text not null,
  unique (order_id, dish_id, kind)
);
alter table kds_private.stock_movements enable row level security;
revoke all on kds_private.stock_movements from public, anon, authenticated;

create index orders_pickup_unpaid_idx on public.orders (created_at, id)
where order_type = 'pickup' and pickup_tracks_payment and pickup_paid_at is null and status = 'Entregada';
create index orders_pickup_paid_idx on public.orders (pickup_paid_at)
where pickup_paid_at is not null;
create index table_bills_paid_at_idx on public.table_bills (paid_at) where status = 'paid';
create index order_ready_events_idx on kds_private.order_transition_events (order_id, created_at)
where action = 'ready';

alter policy "staff read permitted orders" on public.orders
using (case (select role from public.profiles where id = (select auth.uid()))
  when 'waiter' then submitted_by = (select auth.uid())
    or status in ('Pendiente', 'En preparación', 'Lista')
    or (status = 'Entregada' and order_type = 'pickup' and pickup_tracks_payment and pickup_paid_at is null)
    or (status = 'Entregada' and order_type = 'table' and (
      completed_at >= now() - interval '10 minutes'
      or exists (select 1 from public.table_bills b where b.id = orders.bill_id and b.status = 'open')
    ))
  when 'kitchen' then true
  when 'admin' then true
  else false
end);

create function kds_private.adjust_dish_stock(p_dish_id uuid, p_quantity integer, p_expected_version integer, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_dish public.dishes%rowtype;
begin
  perform kds_private.require_billing_staff(true);
  if p_quantity < 0 or coalesce(char_length(btrim(p_reason)), 0) not between 1 and 200 then
    raise exception using errcode = 'KD001', message = 'Indica un stock válido y el motivo del ajuste';
  end if;
  select * into v_dish from public.dishes where id = p_dish_id for no key update;
  if not found then raise exception using errcode = 'KD001', message = 'El producto ya no existe'; end if;
  if v_dish.stock_version is distinct from p_expected_version then
    raise exception using errcode = 'KD003', message = 'El stock cambió. Revisa la cantidad actual y vuelve a ingresar el ajuste';
  end if;
  if v_dish.stock_quantity is not distinct from p_quantity then return; end if;
  update public.dishes set stock_quantity = p_quantity, stock_version = stock_version + 1 where id = p_dish_id;
  insert into kds_private.stock_movements (dish_id, actor_id, kind, previous_quantity, new_quantity, reason)
  values (p_dish_id, auth.uid(), 'adjustment', v_dish.stock_quantity, p_quantity, btrim(p_reason));
end;
$$;

create function kds_private.handle_order_cancellation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_stock record;
begin
  if old.pickup_paid_at is not null then
    raise exception using errcode = 'KD001', message = 'El pedido ya cobrado no se puede anular';
  end if;
  if old.status = 'Pendiente' then
    for v_stock in
      select d.id, d.stock_quantity, m.previous_quantity - m.new_quantity as quantity
      from kds_private.stock_movements m join public.dishes d on d.id = m.dish_id
      where m.order_id = old.id and m.kind = 'submission' and d.stock_quantity is not null
      order by d.id for no key update of d
    loop
      update public.dishes set stock_quantity = stock_quantity + v_stock.quantity, stock_version = stock_version + 1
      where id = v_stock.id;
      insert into kds_private.stock_movements (dish_id, order_id, actor_id, kind, previous_quantity, new_quantity, reason)
      values (v_stock.id, old.id, auth.uid(), 'cancellation', v_stock.stock_quantity,
        v_stock.stock_quantity + v_stock.quantity, 'Cancelación antes de preparar');
    end loop;
  end if;
  return new;
end;
$$;
create trigger order_stock_cancellation before update of status on public.orders for each row
when (new.status = 'Cancelada' and old.status <> 'Cancelada') execute function kds_private.handle_order_cancellation();

create function kds_private.register_pickup_payment(p_order_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_order public.orders%rowtype; v_total numeric;
begin
  perform kds_private.require_billing_staff();
  select * into v_order from public.orders where id = p_order_id and order_type = 'pickup' for update;
  if not found or not v_order.pickup_tracks_payment or v_order.status = 'Cancelada' then
    raise exception using errcode = 'KD001', message = 'El pedido no está disponible para registrar el pago';
  end if;
  if v_order.pickup_paid_at is null then
    select sum(quantity * unit_price) into v_total from public.order_items where order_id = p_order_id
    having count(*) > 0 and count(*) = count(unit_price);
    if v_total is null then
      raise exception using errcode = 'KD001', message = 'El pedido tiene productos sin precio registrado';
    end if;
    update public.orders set pickup_paid_at = clock_timestamp(), pickup_paid_total = v_total, pickup_paid_by = auth.uid()
    where id = p_order_id returning * into v_order;
  end if;
  return jsonb_build_object('id', v_order.id, 'paid_at', v_order.pickup_paid_at, 'total', v_order.pickup_paid_total::text);
end;
$$;

create function kds_private.find_pickup_payment(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform kds_private.require_billing_staff();
  return (select jsonb_build_object('id', id, 'paid_at', pickup_paid_at, 'total', pickup_paid_total::text)
    from public.orders where id = p_order_id and order_type = 'pickup' and pickup_paid_at is not null);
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

  -- Todos los envíos bloquean los productos en el mismo orden antes de tomar precios y descontar stock.
  perform d.id from public.dishes d where d.id in (
    select (item->>'dish_id')::uuid from jsonb_array_elements(p_items) as lines(item)
  ) order by d.id for no key update;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_dish_id := (v_item->>'dish_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    select name into v_dish_name from public.dishes where id = v_dish_id and available;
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

create or replace function kds_private.submit_order(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text, p_last_released_at timestamptz, p_note text
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor_id uuid := auth.uid();
  v_order_id uuid;
  v_stock record;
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
  if exists (select 1 from public.order_items where order_id = v_order_id and unit_price is null) then
    raise exception using errcode = 'KD001', message = 'Un producto no tiene precio. Pide al administrador que actualice el menú';
  end if;

  for v_stock in
    select d.id, d.name, d.stock_quantity, sum(i.quantity) as quantity
    from public.order_items i join public.dishes d on d.id = i.dish_id
    where i.order_id = v_order_id and d.stock_quantity is not null
    group by d.id order by d.id
  loop
    if v_stock.quantity > v_stock.stock_quantity then
      raise exception using errcode = 'KD004',
        message = format('Stock insuficiente para %s. Disponibles: %s', v_stock.name, v_stock.stock_quantity);
    end if;
    update public.dishes set stock_quantity = stock_quantity - v_stock.quantity, stock_version = stock_version + 1
    where id = v_stock.id;
    insert into kds_private.stock_movements (dish_id, order_id, actor_id, kind, previous_quantity, new_quantity, reason)
    values (v_stock.id, v_order_id, v_actor_id, 'submission', v_stock.stock_quantity,
      v_stock.stock_quantity - v_stock.quantity, 'Envío de comanda');
  end loop;

  update public.orders set bill_id = v_bill_id, note = nullif(btrim(p_note), ''),
    pickup_tracks_payment = p_order_type = 'pickup' where id = v_order_id;
  return v_order_id;
end;
$$;

create or replace function kds_private.submit_order(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_pickup_reference text, p_order_type text, p_last_released_at timestamptz
)
returns uuid language sql security definer set search_path = '' as $$
  select kds_private.submit_order(p_request_id, p_table_id, p_items, p_pickup_reference, p_order_type, p_last_released_at, null);
$$;

create function kds_private.sales_report(p_from date, p_to date, p_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_start timestamptz; v_end timestamptz; v_result jsonb;
begin
  perform kds_private.require_billing_staff(true);
  if p_from is null or p_to is null or p_from > p_to or coalesce(p_offset, -1) < 0 then
    raise exception using errcode = 'KD001', message = 'Selecciona un rango de fechas válido';
  end if;
  v_start := p_from::timestamp at time zone 'America/Lima';
  v_end := (p_to + 1)::timestamp at time zone 'America/Lima';

  with receipts as materialized (
    select b.id, 'table' as channel, b.paid_at, b.paid_total as total,
      coalesce((select o.table_name from public.orders o where o.bill_id = b.id order by o.created_at, o.id limit 1),
        t.name) as reference
    from public.table_bills b
    join public.table_visits v on v.id = b.visit_id
    join public.restaurant_tables t on t.id = v.table_id
    where b.status = 'paid' and b.paid_at >= v_start and b.paid_at < v_end
    union all
    select o.id, 'pickup', o.pickup_paid_at, o.pickup_paid_total, o.pickup_reference
    from public.orders o where o.pickup_paid_at >= v_start and o.pickup_paid_at < v_end
  ), sold_lines as materialized (
    select r.id, r.channel, i.id as line_id, i.dish_id, i.dish_name, i.unit_price,
      case when o.status = 'Cancelada' then i.delivered_quantity else i.quantity end as quantity
    from receipts r join public.orders o on o.bill_id = r.id
    join public.order_items i on i.order_id = o.id where r.channel = 'table'
    union all
    select r.id, r.channel, i.id, i.dish_id, i.dish_name, i.unit_price, i.quantity
    from receipts r join public.order_items i on i.order_id = r.id where r.channel = 'pickup'
  ), days as (
    select (paid_at at time zone 'America/Lima')::date as day, sum(total) as total, count(*) as count
    from receipts group by 1
  ), product_totals as (
    select dish_id, (array_agg(dish_name order by line_id))[1] as name,
      sum(quantity) as units, sum(quantity * unit_price) as total
    from sold_lines where quantity > 0 group by dish_id
  ), page as (
    select * from receipts order by paid_at desc, channel, id limit 50 offset p_offset
  ), prep as (
    select extract(epoch from evt.first_ready_at - o.created_at) as seconds
    from public.orders o
    cross join lateral (select min(e.created_at) as first_ready_at
      from kds_private.order_transition_events e where e.order_id = o.id and e.action = 'ready') evt
    where o.created_at >= v_start and o.created_at < v_end and evt.first_ready_at is not null
  )
  select jsonb_build_object(
    'summary', (select jsonb_build_object(
      'total', coalesce(sum(total), 0), 'count', count(*),
      'average_ticket', round(avg(total) filter (where total > 0), 2),
      'table_total', coalesce(sum(total) filter (where channel = 'table'), 0),
      'pickup_total', coalesce(sum(total) filter (where channel = 'pickup'), 0)
    ) from receipts),
    'preparation', (select jsonb_build_object('count', count(*), 'average_seconds', round(avg(seconds)),
      'on_time_pct', round(100.0 * count(*) filter (where seconds <= 1500) / nullif(count(*), 0), 1)) from prep),
    'days', coalesce((select jsonb_agg(to_jsonb(d) order by day) from days d), '[]'::jsonb),
    'top_units', coalesce((select jsonb_agg(to_jsonb(p) order by units desc, name, dish_id)
      from (select * from product_totals order by units desc, name, dish_id limit 10) p), '[]'::jsonb),
    'top_amount', coalesce((select jsonb_agg(to_jsonb(p) order by total desc, name, dish_id)
      from (select * from product_totals order by total desc, name, dish_id limit 10) p), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('items', coalesce(
      (select jsonb_agg(jsonb_build_object('id', s.line_id, 'name', s.dish_name, 'quantity', s.quantity,
        'unit_price', s.unit_price, 'total', s.quantity * s.unit_price) order by s.dish_name, s.line_id)
      from sold_lines s where s.id = p.id and s.channel = p.channel and s.quantity > 0), '[]'::jsonb))
      order by paid_at desc, channel, id) from page p), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

create function public.submit_order(
  p_request_id uuid, p_table_id uuid, p_items jsonb, p_last_released_at timestamptz, p_note text
)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.submit_order(p_request_id, p_table_id, p_items, null, 'table', p_last_released_at, p_note);
$$;

create function public.submit_pickup_order(p_request_id uuid, p_pickup_reference text, p_items jsonb, p_note text)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.submit_order(p_request_id, null, p_items, p_pickup_reference, 'pickup', null, p_note);
$$;

create function public.adjust_dish_stock(p_dish_id uuid, p_quantity integer, p_expected_version integer, p_reason text)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.adjust_dish_stock(p_dish_id, p_quantity, p_expected_version, p_reason);
$$;

create function public.register_pickup_payment(p_order_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select kds_private.register_pickup_payment(p_order_id);
$$;

create function public.find_pickup_payment(p_order_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select kds_private.find_pickup_payment(p_order_id);
$$;

create function public.sales_report(p_from date, p_to date, p_offset integer)
returns jsonb language sql security invoker set search_path = '' as $$
  select kds_private.sales_report(p_from, p_to, p_offset);
$$;

revoke all on function kds_private.handle_order_cancellation() from public, anon, authenticated;
revoke all on function kds_private.submit_order(uuid,uuid,jsonb,text,text,timestamptz,text),
  public.submit_order(uuid,uuid,jsonb,timestamptz,text), public.submit_pickup_order(uuid,text,jsonb,text),
  kds_private.register_pickup_payment(uuid), public.register_pickup_payment(uuid),
  kds_private.find_pickup_payment(uuid), public.find_pickup_payment(uuid),
  kds_private.adjust_dish_stock(uuid,integer,integer,text), public.adjust_dish_stock(uuid,integer,integer,text),
  kds_private.sales_report(date,date,integer), public.sales_report(date,date,integer)
from public, anon, authenticated;

grant execute on function kds_private.submit_order(uuid,uuid,jsonb,text,text,timestamptz,text),
  public.submit_order(uuid,uuid,jsonb,timestamptz,text), public.submit_pickup_order(uuid,text,jsonb,text),
  kds_private.register_pickup_payment(uuid), public.register_pickup_payment(uuid),
  kds_private.find_pickup_payment(uuid), public.find_pickup_payment(uuid),
  kds_private.adjust_dish_stock(uuid,integer,integer,text), public.adjust_dish_stock(uuid,integer,integer,text),
  kds_private.sales_report(date,date,integer), public.sales_report(date,date,integer)
to authenticated;

notify pgrst, 'reload schema';
commit;
