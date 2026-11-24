import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MENU_CATEGORIES } from './menuCategories.js';
import LoadingStatus from './LoadingStatus.jsx';
import { formatMoney, priceToCents } from './money.js';
import DishThumbnail from './DishThumbnail.jsx';
import Icon from './Icon.jsx';

const priceChanged = (draft, saved) => priceToCents(draft) !== priceToCents(saved)
  || (priceToCents(draft) === null && String(draft).trim() !== String(saved ?? '').trim());

function DishRow({ dish, save, busy, busyItem, onDirtyChange }) {
  const [name, setName] = useState(dish.name);
  const [available, setAvailable] = useState(dish.available);
  const [category, setCategory] = useState(dish.category);
  const [price, setPrice] = useState(dish.price ?? '');
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(false);
  const previous = useRef(dish);
  const dirty = name.trim() !== dish.name || available !== dish.available || category !== dish.category
    || priceChanged(price, dish.price);

  useEffect(() => {
    const wasDirty = name.trim() !== previous.current.name || available !== previous.current.available
      || category !== previous.current.category || priceChanged(price, previous.current.price);
    if (!wasDirty) { setName(dish.name); setAvailable(dish.available); setCategory(dish.category); setPrice(dish.price ?? ''); }
    previous.current = dish;
  }, [dish.name, dish.available, dish.category, dish.price]);
  useEffect(() => { onDirtyChange(dish.id, dirty); }, [dish.id, dirty, onDirtyChange]);

  return <article className="admin-dish">
    <div className="admin-dish-head">
      <button type="button" className="dish-info admin-dish-toggle" aria-label={`Editar ${dish.name}`} aria-expanded={editing} onClick={() => setEditing(value => !value)}>
        <DishThumbnail name={dish.name} /><span><strong>{dish.name}</strong><span className="dish-price">{dish.category} · {formatMoney(dish.price)}</span></span><Icon name="pen" />
      </button>
      <input type="checkbox" role="switch" className="stock-switch" checked={available} aria-label={`Disponibilidad de ${dish.name}`} onChange={event => {
        setAvailable(event.target.checked);
        setEditing(true);
      }} />
    </div>
    <form hidden={!editing} className="table-row menu-row" onSubmit={async event => {
    event.preventDefault();
    setNotice(null);
    const result = await save(dish.id, name, available, category, price);
    setNotice(result);
  }}>
    <label>Producto
      <input value={name} aria-label={`Nombre del producto ${dish.name}`} onChange={event => {
        setName(event.target.value);
        setNotice(null);
      }} maxLength={80} required />
    </label>
    <label>Categoría
      <select value={category} aria-label={`Categoría de ${dish.name}`} onChange={event => {
        setCategory(event.target.value);
        setNotice(null);
      }}>
        {MENU_CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
    <label>Precio (S/)
      <input value={price} type="text" inputMode="decimal" required
        aria-label={`Precio de ${dish.name}`} aria-invalid={price !== '' && priceToCents(price) === null}
        placeholder={dish.price === null ? 'Sin precio' : '0.00'}
        onChange={event => { setPrice(event.target.value); setNotice(null); }} />
      {price !== '' && priceToCents(price) === null && <span className="field-error">Usa un importe desde 0 con hasta dos decimales.</span>}
    </label>
    <label>Estado
      <select value={String(available)} aria-label={`Estado de ${dish.name}`} onChange={event => {
        setAvailable(event.target.value === 'true');
        setNotice(null);
      }}>
        <option value="true">Disponible</option>
        <option value="false">Agotado</option>
      </select>
    </label>
    <button aria-label={busyItem === dish.id ? `Guardando cambios de ${dish.name}` : `Guardar cambios de ${dish.name}`}
      aria-busy={busyItem === dish.id} disabled={busy || !name.trim() || !dirty || priceToCents(price) === null}>
      {busyItem === dish.id ? 'Guardando…' : 'Guardar'}
    </button>
    {notice && <p className={notice.ok ? 'row-feedback success' : 'row-feedback field-error'} role={notice.ok ? 'status' : 'alert'}>{notice.message}</p>}
  </form></article>;
}

export default function MenuManager({ supabase, active = true, onUnsavedChange }) {
  const [dishes, setDishes] = useState(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Platos');
  const [price, setPrice] = useState('');
  const [billing, setBilling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [busyItem, setBusyItem] = useState(null);
  const [notice, setNotice] = useState(null);
  const [dirtyRows, setDirtyRows] = useState({});
  const saving = useRef(false);

  const onDirtyChange = useCallback((id, dirty) => {
    setDirtyRows(current => current[id] === dirty ? current : { ...current, [id]: dirty });
  }, []);
  const hasUnsavedChanges = Boolean(name.trim() || price) || Object.values(dirtyRows).some(Boolean);

  useEffect(() => { onUnsavedChange?.(hasUnsavedChanges); }, [hasUnsavedChanges, onUnsavedChange]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);

  const refresh = useCallback(async () => {
    const [{ data, error }, status] = await Promise.all([
      supabase.from('dishes').select('id,name,available,category,price').order('name').abortSignal(AbortSignal.timeout(8000)),
      supabase.rpc('get_billing_status').abortSignal(AbortSignal.timeout(8000)),
    ]);
    if (error) {
      setNotice({ warning: true, text: 'No se pudo actualizar el menú. Revisa la conexión.' });
      return false;
    }
    setDishes(data);
    setBilling(status.error ? null : status.data);
    return true;
  }, [supabase]);

  useEffect(() => { if (active) refresh(); }, [active, refresh]);

  async function save(id, dishName, available, dishCategory, dishPrice) {
    const cents = priceToCents(dishPrice);
    if (cents === null) return { ok: false, message: 'Escribe un precio desde 0 con hasta dos decimales.' };
    if (saving.current) return { ok: false, message: 'Espera a que termine el cambio anterior.' };
    saving.current = true;
    setBusy(true);
    setBusyItem(id ?? 'new');
    setNotice(null);
    const { error } = await supabase.rpc('save_menu_item', {
      p_id: id, p_name: dishName, p_available: available, p_category: dishCategory, p_price: (cents / 100).toFixed(2),
    }).abortSignal(AbortSignal.timeout(8000));
    const result = error ? { ok: false, message: error.code === 'KD001' || error.code === '42501'
      ? error.message : 'No se confirmó el cambio. Revisa el menú antes de repetirlo.' } : { ok: true, message: 'Cambios guardados.' };
    if (error && !id) setNotice({ warning: true, text: result.message });
    if (!error) {
      if (!id) { setName(''); setCategory('Platos'); setPrice(''); }
      if (await refresh() && !id) setNotice({ text: 'Producto agregado.' });
    }
    setBusy(false);
    setBusyItem(null);
    saving.current = false;
    return result;
  }

  async function activateBilling() {
    if (saving.current || !window.confirm('¿Activar las cuentas de mesa? Todas las mesas deben estar libres y los productos disponibles deben tener precio. Actualiza los dispositivos antes de iniciar el servicio.')) return;
    saving.current = true;
    setBusy(true);
    setBusyItem('activate');
    try {
      const { error } = await supabase.rpc('enable_table_billing').abortSignal(AbortSignal.timeout(8000));
      await refresh();
      setNotice(error ? { warning: true, text: ['KD001', '42501'].includes(error.code) ? error.message
        : 'No se confirmó la activación. Actualiza el menú para comprobar su estado.' } : { text: 'Cuentas de mesa activadas.' });
    } finally { saving.current = false; setBusy(false); setBusyItem(null); }
  }

  return <>
    <div className="sr-only">
      <h1>Editar menú</h1>
    </div>
    {hasUnsavedChanges && <p className="draft-save-state" role="status">Tienes cambios del menú sin guardar.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.text}</p>}
    <div className="admin-menu-layout">
      <div className="admin-menu-settings">
        {billing && <section className="card admin-billing-status">
          <h2>Cuentas de mesa</h2>
          <p>{billing.enabled ? 'Activadas. El mesero puede cobrar y liberar la mesa desde su cuenta.'
            : `Productos disponibles sin precio: ${billing.unpriced_count}. Configura sus precios y deja las mesas libres para activar las cuentas.`}</p>
          {!billing.enabled && <button disabled={busy || hasUnsavedChanges || billing.unpriced_count > 0}
            aria-busy={busyItem === 'activate'} onClick={activateBilling}>
            {busyItem === 'activate' ? 'Activando…' : 'Activar cuentas de mesa'}
          </button>}
        </section>}
        <section className="card">
          <h2>Nuevo producto</h2>
          <form className="table-controls" onSubmit={event => { event.preventDefault(); save(null, name, true, category, price); }}>
            <label>Nombre del producto<input value={name} onChange={event => setName(event.target.value)} maxLength={80} required /></label>
            <label>Categoría
              <select value={category} onChange={event => setCategory(event.target.value)}>
                {MENU_CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label>Precio (S/)
              <input value={price} inputMode="decimal" required placeholder="0.00"
                aria-invalid={price !== '' && priceToCents(price) === null} onChange={event => setPrice(event.target.value)} />
              {price !== '' && priceToCents(price) === null && <span className="field-error">Usa un importe desde 0 con hasta dos decimales.</span>}
            </label>
            <button disabled={busy || !name.trim() || priceToCents(price) === null} aria-busy={busyItem === 'new'}>
              {busyItem === 'new' ? 'Agregando…' : 'Agregar producto'}
            </button>
          </form>
        </section>
      </div>
      <section className="card admin-menu-products">
        <h2>Productos del menú</h2>
        {!dishes && <LoadingStatus>Cargando menú…</LoadingStatus>}
        {dishes?.length === 0 && <p>No hay productos registrados.</p>}
        {dishes?.map(dish => <DishRow key={dish.id} dish={dish} save={save} busy={busy}
          busyItem={busyItem} onDirtyChange={onDirtyChange} />)}
      </section>
    </div>
  </>;
}
