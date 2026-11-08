-- Aplicar sobre el proyecto que ya tiene supabase/sprint1.sql.
begin;

alter table public.orders
  add column submitted_by uuid references auth.users(id) on delete set null,
  add column request_id uuid,
  add constraint orders_submission_key unique (submitted_by, request_id),
  drop constraint orders_status_check,
  add constraint orders_status_check check (status in ('Pendiente', 'En preparación', 'Lista'));

alter table public.order_items add column note text;

create function public.submit_order(p_request_id uuid, p_table_id uuid, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_waiter_id uuid := auth.uid();
  v_order_id uuid;
  v_table_name text;
  v_item jsonb;
  v_dish_id uuid;
  v_dish_name text;
  v_quantity integer;
begin
  if not exists (select 1 from public.profiles where id = v_waiter_id and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  if p_request_id is null then
    raise exception using errcode = 'KD001', message = 'Falta el identificador del intento';
  end if;

  -- Los reintentos del mismo mesero esperan al primero. Si ya se guardó,
  -- se devuelve su ID incluso si después cambiaron la mesa o el catálogo.
  perform pg_advisory_xact_lock(hashtextextended(v_waiter_id::text || ':' || p_request_id::text, 0));
  select id into v_order_id from public.orders
  where submitted_by = v_waiter_id and request_id = p_request_id;
  if found then return v_order_id; end if;

  select name into v_table_name from public.restaurant_tables
  where id = p_table_id and active for share;
  if not found then
    raise exception using errcode = 'KD001', message = 'La mesa ya no está disponible';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;
  if jsonb_array_length(p_items) = 0 then
    raise exception using errcode = 'KD001', message = 'Agrega al menos un plato';
  end if;

  insert into public.orders(table_id, table_name, submitted_by, request_id)
  values (p_table_id, v_table_name, v_waiter_id, p_request_id)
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

  return v_order_id;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode = 'KD001', message = 'Revisa los platos y las cantidades';
end;
$$;

create function public.find_submitted_order(p_request_id uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_waiter_id uuid := auth.uid();
begin
  if not exists (select 1 from public.profiles where id = v_waiter_id and role = 'waiter') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;
  return (select id from public.orders where submitted_by = v_waiter_id and request_id = p_request_id);
end;
$$;

create function public.start_preparation(p_order_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'kitchen') then
    raise exception using errcode = '42501', message = 'Acceso denegado';
  end if;

  update public.orders set status = 'En preparación'
  where id = p_order_id and status = 'Pendiente';
  if not found then
    raise exception using errcode = 'KD001', message = 'La comanda ya no está pendiente';
  end if;
end;
$$;

-- Las pestañas que todavía tengan el sprint 1 pueden seguir enviando comandas.
create or replace function public.create_order(p_table_id uuid, p_items jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select public.submit_order(gen_random_uuid(), p_table_id, p_items);
$$;

revoke all on function public.submit_order(uuid, uuid, jsonb),
  public.find_submitted_order(uuid), public.start_preparation(uuid) from public, anon;
grant execute on function public.submit_order(uuid, uuid, jsonb),
  public.find_submitted_order(uuid), public.start_preparation(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
