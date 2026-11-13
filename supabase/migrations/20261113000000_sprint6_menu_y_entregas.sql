-- Requiere los sprints 1 a 5. Aplicar antes de publicar la app de este sprint.
begin;

create policy "admins read all dishes" on public.dishes for select to authenticated
using (exists (
  select 1 from public.profiles
  where id = (select auth.uid()) and role = 'admin'
));

create function kds_private.save_dish(p_id uuid, p_name text, p_available boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  p_name := btrim(p_name);
  if p_name is null or char_length(p_name) not between 1 and 80 or p_available is null then
    raise exception using errcode = 'KD001', message = 'Escribe un nombre de plato de hasta 80 caracteres';
  end if;

  if p_id is null then
    insert into public.dishes(name, available) values (p_name, p_available)
    returning id into v_id;
  else
    update public.dishes set name = p_name, available = p_available where id = p_id
    returning id into v_id;
    if not found then
      raise exception using errcode = 'KD001', message = 'El plato ya no existe';
    end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception using errcode = 'KD001', message = 'Ya existe un plato con ese nombre';
end;
$$;

create function public.save_dish(p_id uuid, p_name text, p_available boolean)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.save_dish(p_id, p_name, p_available);
$$;

-- Cualquier mesero puede entregar porciones listas de una mesa, incluso de
-- comandas previas sin submitted_by. Se conserva el bloqueo por comanda.
create or replace function kds_private.deliver_portion(p_item_id uuid, p_expected_delivered integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order_id uuid;
  v_status text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  select o.id, o.status into v_order_id, v_status
  from public.orders o join public.order_items i on i.order_id = o.id
  where i.id = p_item_id and o.order_type = 'table'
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

revoke all on function public.save_dish(uuid, text, boolean),
  kds_private.save_dish(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.save_dish(uuid, text, boolean),
  kds_private.save_dish(uuid, text, boolean) to authenticated;

commit;
