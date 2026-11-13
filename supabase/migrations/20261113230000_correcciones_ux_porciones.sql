-- Requiere la migración del sprint 6. Aplicar antes de publicar esta versión.
begin;

alter table public.restaurant_tables add column last_released_at timestamptz;

create function kds_private.record_table_release()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.occupied and not new.occupied then
    new.last_released_at := clock_timestamp();
  end if;
  return new;
end;
$$;
create trigger record_table_release before update of occupied on public.restaurant_tables
  for each row execute function kds_private.record_table_release();
revoke all on function kds_private.record_table_release() from public, anon, authenticated;

alter table public.orders
  add column completed_at timestamptz,
  add constraint orders_completed_at_check check (completed_at is null or status = 'Entregada');
create index orders_recent_completed_idx on public.orders (completed_at desc)
  where status = 'Entregada' and order_type = 'table';

-- Los meseros ya consultan todas las comandas activas. La ventana reciente
-- permite corregir también una entrega final hecha en una comanda ajena.
alter policy "staff read permitted orders" on public.orders
using (case (select role from public.profiles where id = (select auth.uid()))
  when 'waiter' then submitted_by = (select auth.uid())
    or status in ('Pendiente', 'En preparación', 'Lista')
    or (status = 'Entregada' and order_type = 'table' and completed_at >= now() - interval '10 minutes')
  when 'kitchen' then true
  when 'admin' then true
  else false
end);

-- El historial queda fuera del esquema expuesto. Solo las RPC autorizadas escriben aquí.
create table kds_private.portion_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders(id),
  item_id uuid not null references public.order_items(id),
  actor_id uuid not null,
  action text not null check (action in ('ready', 'undo_ready', 'delivered', 'undo_delivered')),
  before_quantity integer not null check (before_quantity >= 0),
  after_quantity integer not null check (after_quantity >= 0),
  constraint portion_events_delta_check check (
    (action in ('ready', 'delivered') and after_quantity = before_quantity + 1)
    or (action in ('undo_ready', 'undo_delivered') and after_quantity = before_quantity - 1)
  ),
  created_at timestamptz not null default now()
);
create index portion_events_order_created_idx on kds_private.portion_events (order_id, created_at desc);
create index portion_events_item_id_idx on kds_private.portion_events (item_id);
alter table kds_private.portion_events enable row level security;
revoke all on kds_private.portion_events from public, anon, authenticated;
revoke all on sequence kds_private.portion_events_id_seq from public, anon, authenticated;

create or replace function kds_private.mark_portion_ready(p_item_id uuid, p_expected_ready integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_status text;
  v_new_ready integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('kitchen', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id for update of o;
  if not found or v_status <> 'En preparación' then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está en preparación';
  end if;

  update public.order_items set ready_quantity = ready_quantity + 1
  where id = p_item_id and ready_quantity = p_expected_ready and ready_quantity < quantity
  returning ready_quantity into v_new_ready;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o no quedan porciones por preparar';
  end if;

  insert into kds_private.portion_events(order_id, item_id, actor_id, action, before_quantity, after_quantity)
  values (v_order_id, p_item_id, auth.uid(), 'ready', p_expected_ready, v_new_ready);

  if not exists (select 1 from public.order_items where order_id = v_order_id and ready_quantity < quantity) then
    update public.orders set status = 'Lista' where id = v_order_id;
  end if;
end;
$$;

create or replace function kds_private.deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_status text;
  v_new_delivered integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id and o.order_type = 'table' for update of o;
  if not found or v_status not in ('En preparación', 'Lista') then
    raise exception using errcode = 'KD001', message = 'La comanda no está disponible para entrega';
  end if;

  update public.order_items set delivered_quantity = delivered_quantity + 1
  where id = p_item_id and delivered_quantity = p_expected_delivered and delivered_quantity < ready_quantity
  returning delivered_quantity into v_new_delivered;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o no hay porciones listas para entregar';
  end if;

  insert into kds_private.portion_events(order_id, item_id, actor_id, action, before_quantity, after_quantity)
  values (v_order_id, p_item_id, auth.uid(), 'delivered', p_expected_delivered, v_new_delivered);

  if v_status = 'Lista'
    and not exists (select 1 from public.order_items where order_id = v_order_id and delivered_quantity < quantity) then
    update public.orders set status = 'Entregada', completed_at = now() where id = v_order_id;
  end if;
end;
$$;

create function kds_private.undo_portion_ready(p_item_id uuid, p_expected_ready integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_status text;
  v_new_ready integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('kitchen', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id for update of o;
  if not found or v_status not in ('En preparación', 'Lista') then
    raise exception using errcode = 'KD001', message = 'La comanda ya no admite correcciones de cocina';
  end if;

  update public.order_items set ready_quantity = ready_quantity - 1
  where id = p_item_id and ready_quantity = p_expected_ready and ready_quantity > delivered_quantity
  returning ready_quantity into v_new_ready;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o la porción ya fue entregada';
  end if;

  insert into kds_private.portion_events(order_id, item_id, actor_id, action, before_quantity, after_quantity)
  values (v_order_id, p_item_id, auth.uid(), 'undo_ready', p_expected_ready, v_new_ready);
  if v_status = 'Lista' then
    update public.orders set status = 'En preparación' where id = v_order_id;
  end if;
end;
$$;

create function kds_private.undo_deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_table_id uuid;
  v_status text;
  v_occupied boolean;
  v_last_released_at timestamptz;
  v_completed_at timestamptz;
  v_new_delivered integer;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  -- La liberación toma primero el bloqueo de la mesa. Mantener el mismo orden evita carreras.
  select o.table_id into v_table_id
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id and o.order_type = 'table';
  if not found then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está disponible';
  end if;
  select occupied, last_released_at into v_occupied, v_last_released_at from public.restaurant_tables
  where id = v_table_id and active for no key update;
  if not found then
    raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible';
  end if;

  select o.id, o.status, o.completed_at into v_order_id, v_status, v_completed_at
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id and o.order_type = 'table' for update of o;
  if not found or v_status not in ('En preparación', 'Lista', 'Entregada') then
    raise exception using errcode = 'KD001', message = 'La comanda ya no admite correcciones de entrega';
  end if;
  if v_status = 'Entregada' and (not v_occupied or v_completed_at is null
    or v_last_released_at is not null and v_completed_at <= v_last_released_at) then
    raise exception using errcode = 'KD001', message = 'La mesa ya fue liberada desde esta entrega. No se puede reabrir';
  end if;

  update public.order_items set delivered_quantity = delivered_quantity - 1
  where id = p_item_id and delivered_quantity = p_expected_delivered and delivered_quantity > 0
  returning delivered_quantity into v_new_delivered;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o no hay entregas por corregir';
  end if;

  insert into kds_private.portion_events(order_id, item_id, actor_id, action, before_quantity, after_quantity)
  values (v_order_id, p_item_id, auth.uid(), 'undo_delivered', p_expected_delivered, v_new_delivered);
  if v_status = 'Entregada' then
    update public.orders set status = 'Lista', completed_at = null where id = v_order_id;
  end if;
end;
$$;

create function public.undo_portion_ready(p_item_id uuid, p_expected_ready integer)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.undo_portion_ready(p_item_id, p_expected_ready);
$$;
create function public.undo_deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.undo_deliver_portion(p_item_id, p_expected_delivered);
$$;

revoke all on function kds_private.undo_portion_ready(uuid, integer),
  kds_private.undo_deliver_portion(uuid, integer),
  public.undo_portion_ready(uuid, integer), public.undo_deliver_portion(uuid, integer)
  from public, anon, authenticated;
grant execute on function kds_private.undo_portion_ready(uuid, integer),
  kds_private.undo_deliver_portion(uuid, integer),
  public.undo_portion_ready(uuid, integer), public.undo_deliver_portion(uuid, integer)
  to authenticated;

notify pgrst, 'reload schema';
commit;
