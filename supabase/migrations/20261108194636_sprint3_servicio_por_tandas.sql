-- Requiere el esquema del sprint 2.
begin;

alter table public.orders
  add column cancelled_at timestamptz,
  drop constraint orders_status_check,
  add constraint orders_status_check
    check (status in ('Pendiente', 'En preparación', 'Lista', 'Entregada', 'Cancelada')),
  add constraint orders_cancelled_at_check
    check ((status = 'Cancelada') = (cancelled_at is not null));

alter table public.order_items
  add column ready_quantity integer not null default 0,
  add column delivered_quantity integer not null default 0,
  add constraint order_items_portions_check
    check (0 <= delivered_quantity and delivered_quantity <= ready_quantity and ready_quantity <= quantity);

-- Lista ya significaba preparación completa. El esquema anterior no registraba entregas.
update public.order_items i
set ready_quantity = i.quantity
from public.orders o
where o.id = i.order_id and o.status = 'Lista';

create index if not exists order_items_order_id_idx on public.order_items (order_id);

create policy "waiters read own orders" on public.orders for select to authenticated
using (
  submitted_by = (select auth.uid())
  and exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'waiter')
);

create policy "waiters read own order items" on public.order_items for select to authenticated
using (
  exists (select 1 from public.orders o where o.id = order_id and o.submitted_by = (select auth.uid()))
);

-- Las escrituras desde la app pasan por las RPC. SELECT sigue sujeto a RLS.
revoke all on public.profiles, public.restaurant_tables, public.dishes, public.orders, public.order_items
  from public, anon, authenticated;
grant select on public.profiles, public.restaurant_tables, public.dishes, public.orders, public.order_items
  to authenticated;

-- Las funciones con privilegios viven fuera del esquema expuesto por PostgREST.
create schema kds_private;
revoke all on schema kds_private from public, anon, authenticated;
grant usage on schema kds_private to authenticated;

create function kds_private.mark_portion_ready(p_item_id uuid, p_expected_ready integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_status text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role in ('kitchen', 'admin')) then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  -- Serializa todas las acciones de una comanda antes de cambiar cualquier línea.
  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id
  for update of o;

  if not found or v_status <> 'En preparación' then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está en preparación';
  end if;

  -- Un toque repetido o un segundo dispositivo con el mismo conteo no suma otra vez.
  update public.order_items set ready_quantity = ready_quantity + 1
  where id = p_item_id and ready_quantity = p_expected_ready and ready_quantity < quantity;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o no quedan porciones por preparar';
  end if;

  if not exists (select 1 from public.order_items where order_id = v_order_id and ready_quantity < quantity) then
    update public.orders set status = 'Lista' where id = v_order_id;
  end if;
end;
$$;

create function kds_private.deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_waiter_id uuid := auth.uid();
  v_order_id uuid;
  v_status text;
begin
  if not exists (select 1 from public.profiles where id = v_waiter_id and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id and o.submitted_by = v_waiter_id
  for update of o;

  if not found or v_status not in ('En preparación', 'Lista') then
    raise exception using errcode = 'KD001', message = 'La comanda no está disponible para entrega';
  end if;

  update public.order_items set delivered_quantity = delivered_quantity + 1
  where id = p_item_id and delivered_quantity = p_expected_delivered and delivered_quantity < ready_quantity;
  if not found then
    raise exception using errcode = 'KD001', message = 'El conteo cambió o no hay porciones listas para entregar';
  end if;

  if v_status = 'Lista'
    and not exists (select 1 from public.order_items where order_id = v_order_id and delivered_quantity < quantity) then
    update public.orders set status = 'Entregada' where id = v_order_id;
  end if;
end;
$$;

create function kds_private.cancel_order(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_waiter_id uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_waiter_id and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  update public.orders set status = 'Cancelada', cancelled_at = now()
  where id = p_order_id and submitted_by = v_waiter_id and status in ('Pendiente', 'En preparación');
  if not found then
    raise exception using errcode = 'KD001', message = 'Solo se pueden cancelar tus comandas pendientes o en preparación';
  end if;
end;
$$;

create function public.mark_portion_ready(p_item_id uuid, p_expected_ready integer)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.mark_portion_ready(p_item_id, p_expected_ready);
$$;

create function public.deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.deliver_portion(p_item_id, p_expected_delivered);
$$;

create function public.cancel_order(p_order_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select kds_private.cancel_order(p_order_id);
$$;

revoke all on function kds_private.mark_portion_ready(uuid, integer),
  kds_private.deliver_portion(uuid, integer), kds_private.cancel_order(uuid),
  public.mark_portion_ready(uuid, integer), public.deliver_portion(uuid, integer), public.cancel_order(uuid)
  from public, anon, authenticated;
grant execute on function kds_private.mark_portion_ready(uuid, integer),
  kds_private.deliver_portion(uuid, integer), kds_private.cancel_order(uuid),
  public.mark_portion_ready(uuid, integer), public.deliver_portion(uuid, integer), public.cancel_order(uuid)
  to authenticated;

-- Los cambios parciales actualizan la línea aunque el estado de la comanda siga igual.
alter publication supabase_realtime add table public.order_items;
notify pgrst, 'reload schema';
commit;
