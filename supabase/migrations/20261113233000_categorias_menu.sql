-- Requiere la migración de correcciones de porciones. Aplicar antes de publicar el frontend.
begin;

-- Los productos existentes conservan la categoría Platos.
alter table public.dishes
  add column category text not null default 'Platos'
  constraint dishes_category_check check (category in ('Platos', 'Bebidas', 'Agregados', 'Especiales'));

-- Se conserva save_dish para las pestañas antiguas mientras reciben la actualización.
create function kds_private.save_menu_item(p_id uuid, p_name text, p_available boolean, p_category text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if p_category is null or p_category not in ('Platos', 'Bebidas', 'Agregados', 'Especiales') then
    raise exception using errcode = 'KD001', message = 'Elige una categoría válida';
  end if;

  -- save_dish valida el rol de administrador, el nombre y la disponibilidad.
  v_id := kds_private.save_dish(p_id, p_name, p_available);
  update public.dishes set category = p_category where id = v_id;
  return v_id;
end;
$$;

create function public.save_menu_item(p_id uuid, p_name text, p_available boolean, p_category text)
returns uuid language sql security invoker set search_path = '' as $$
  select kds_private.save_menu_item(p_id, p_name, p_available, p_category);
$$;

revoke all on function public.save_menu_item(uuid, text, boolean, text),
  kds_private.save_menu_item(uuid, text, boolean, text) from public, anon, authenticated;
grant execute on function public.save_menu_item(uuid, text, boolean, text),
  kds_private.save_menu_item(uuid, text, boolean, text) to authenticated;

commit;
