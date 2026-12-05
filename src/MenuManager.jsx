import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MENU_CATEGORIES } from './menuCategories.js';
import LoadingStatus from './LoadingStatus.jsx';
import { formatMoney, priceToCents } from './money.js';
import DishThumbnail from './DishThumbnail.jsx';
import Icon from './Icon.jsx';

const priceChanged = (draft, saved) => priceToCents(draft) !== priceToCents(saved)
  || (priceToCents(draft) === null && String(draft).trim() !== String(saved ?? '').trim());

function StockEditor({ dish, adjustStock, onDirtyChange }) {
  const [draft, setDraft] = useState(null);
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const quantity = draft?.quantity ?? String(dish.stock_quantity ?? '');
  const dirty = draft !== null && (quantity !== String(dish.stock_quantity ?? '') || Boolean(draft.reason));
  const valid = quantity === '' || (/^\d+$/.test(quantity) && Number(quantity) <= 2147483647);

  useEffect(() => { onDirtyChange(`stock:${dish.id}`, dirty); }, [dish.id, dirty, onDirtyChange]);

  function change(next) {
    setNotice(null);
    setDraft({ quantity, reason: '', version: dish.stock_version, ...draft, ...next });
  }

  return <form className="stock-editor" onSubmit={async event => {
    event.preventDefault();
    if (pending.current || !draft || !valid || !draft.reason.trim()) return;
    pending.current = true;
    setSaving(true);
    setNotice(null);
    try {
      const result = await adjustStock(dish.id, quantity === '' ? null : Number(quantity), draft.version, draft.reason.trim());
      setNotice(result);
      if (result.ok || result.stale) setDraft(null);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }}>
    <label>Stock disponible
      <input value={quantity} inputMode="numeric" placeholder="Sin control de stock" aria-invalid={!valid}
        aria-label={`Stock disponible de ${dish.name}`} disabled={saving} onChange={event => change({ quantity: event.target.value })} />
    </label>
    <label>Motivo del ajuste
      <input value={draft?.reason ?? ''} required maxLength={200} aria-label={`Motivo del ajuste de ${dish.name}`}
        disabled={saving} onChange={event => change({ reason: event.target.value })} />
    </label>
    <p className="help-text">Deja la cantidad vacía para desactivar el control. Cero unidades figura como agotado.</p>
    <button disabled={saving || !dirty || !valid || !draft?.reason.trim()} aria-busy={saving} aria-label={`Guardar stock de ${dish.name}`}>Guardar stock</button>
    {notice && <p className={notice.ok ? 'row-feedback success' : 'row-feedback field-error'} role={notice.ok ? 'status' : 'alert'}>{notice.message}</p>}
  </form>;
}

function DishRow({ dish, save, adjustStock, busy, busyItem, onDirtyChange }) {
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
        <DishThumbnail name={dish.name} /><span><strong>{dish.name}</strong><span className="dish-price">{dish.category} · {formatMoney(dish.price)}</span>
          <span className="dish-stock">{dish.stock_quantity == null ? 'Sin control de stock' : dish.stock_quantity === 0 ? 'Agotado · 0 unidades' : `${dish.stock_quantity} unidades disponibles`}</span></span><Icon name="pen" />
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
  </form>
  <div hidden={!editing}><StockEditor dish={dish} adjustStock={adjustStock} onDirtyChange={onDirtyChange} /></div>
  </article>;
}

export default function MenuManager({ supabase, active = true, onUnsavedChange }) {
  const [dishes, setDishes] = useState(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Platos');
  const [price, setPrice] = useState('');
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
    const { data, error } = await supabase.from('dishes').select('id,name,available,category,price,stock_quantity,stock_version').order('name').abortSignal(AbortSignal.timeout(8000));
    if (error) {
      setNotice({ warning: true, text: 'No se pudo actualizar el menú. Revisa la conexión.' });
      return false;
    }
    setDishes(data);
    return true;
  }, [supabase]);

  useEffect(() => { if (active) refresh(); }, [active, refresh]);

  async function adjustStock(id, quantity, version, reason) {
    try {
      const { error } = await supabase.rpc('adjust_dish_stock', {
        p_dish_id: id, p_quantity: quantity, p_expected_version: version, p_reason: reason,
      }).abortSignal(AbortSignal.timeout(8000));
      if (error) {
        const stale = error.code === 'KD003';
        if (stale) await refresh();
        return { ok: false, stale, message: ['KD001', 'KD003', '42501'].includes(error.code)
          ? error.message : 'No se confirmó el ajuste. Consulta el stock antes de volver a guardarlo.' };
      }
      await refresh();
      return { ok: true, message: 'Stock actualizado.' };
    } catch {
      return { ok: false, message: 'No se confirmó el ajuste. Consulta el stock antes de volver a guardarlo.' };
    }
  }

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

  return <>
    <div className="sr-only">
      <h1>Editar menú</h1>
    </div>
    {hasUnsavedChanges && <p className="draft-save-state" role="status">Tienes cambios del menú sin guardar.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.text}</p>}
    <div className="admin-menu-layout">
      <div className="admin-menu-settings">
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
        {dishes?.map(dish => <DishRow key={dish.id} dish={dish} save={save} adjustStock={adjustStock} busy={busy}
          busyItem={busyItem} onDirtyChange={onDirtyChange} />)}
      </section>
    </div>
  </>;
}
