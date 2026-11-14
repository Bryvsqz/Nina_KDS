import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MENU_CATEGORIES } from './menuCategories.js';
import LoadingStatus from './LoadingStatus.jsx';

function DishRow({ dish, save, busy, busyItem, onDirtyChange }) {
  const [name, setName] = useState(dish.name);
  const [available, setAvailable] = useState(dish.available);
  const [category, setCategory] = useState(dish.category);
  const [notice, setNotice] = useState(null);
  const previous = useRef({ name: dish.name, available: dish.available, category: dish.category });
  const dirty = name.trim() !== dish.name || available !== dish.available || category !== dish.category;

  useEffect(() => {
    const wasDirty = name.trim() !== previous.current.name || available !== previous.current.available
      || category !== previous.current.category;
    if (!wasDirty) { setName(dish.name); setAvailable(dish.available); setCategory(dish.category); }
    previous.current = { name: dish.name, available: dish.available, category: dish.category };
  }, [dish.name, dish.available, dish.category]);
  useEffect(() => { onDirtyChange(dish.id, dirty); }, [dish.id, dirty, onDirtyChange]);

  return <form className="table-row menu-row" onSubmit={async event => {
    event.preventDefault();
    setNotice(null);
    const result = await save(dish.id, name, available, category);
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
      aria-busy={busyItem === dish.id} disabled={busy || !name.trim() || !dirty}>
      {busyItem === dish.id ? 'Guardando…' : 'Guardar'}
    </button>
    {notice && <p className={notice.ok ? 'row-feedback success' : 'row-feedback field-error'} role={notice.ok ? 'status' : 'alert'}>{notice.message}</p>}
  </form>;
}

export default function MenuManager({ supabase, active = true, onUnsavedChange }) {
  const [dishes, setDishes] = useState(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Platos');
  const [busy, setBusy] = useState(false);
  const [busyItem, setBusyItem] = useState(null);
  const [notice, setNotice] = useState(null);
  const [dirtyRows, setDirtyRows] = useState({});
  const saving = useRef(false);

  const onDirtyChange = useCallback((id, dirty) => {
    setDirtyRows(current => current[id] === dirty ? current : { ...current, [id]: dirty });
  }, []);
  const hasUnsavedChanges = Boolean(name.trim()) || Object.values(dirtyRows).some(Boolean);

  useEffect(() => { onUnsavedChange?.(hasUnsavedChanges); }, [hasUnsavedChanges, onUnsavedChange]);

  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedChanges]);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from('dishes').select('id,name,available,category')
      .order('name').abortSignal(AbortSignal.timeout(8000));
    if (error) {
      setNotice({ warning: true, text: 'No se pudo actualizar el menú. Revisa la conexión.' });
      return false;
    }
    setDishes(data);
    return true;
  }, [supabase]);

  useEffect(() => { if (active) refresh(); }, [active, refresh]);

  async function save(id, dishName, available, dishCategory) {
    if (saving.current) return { ok: false, message: 'Espera a que termine el cambio anterior.' };
    saving.current = true;
    setBusy(true);
    setBusyItem(id ?? 'new');
    setNotice(null);
    const { error } = await supabase.rpc('save_menu_item', {
      p_id: id, p_name: dishName, p_available: available, p_category: dishCategory,
    }).abortSignal(AbortSignal.timeout(8000));
    const result = error ? { ok: false, message: error.code === 'KD001' || error.code === '42501'
      ? error.message : 'No se confirmó el cambio. Revisa el menú antes de repetirlo.' } : { ok: true, message: 'Cambios guardados.' };
    if (error && !id) setNotice({ warning: true, text: result.message });
    if (!error) {
      if (!id) { setName(''); setCategory('Platos'); }
      if (await refresh() && !id) setNotice({ text: 'Producto agregado.' });
    }
    setBusy(false);
    setBusyItem(null);
    saving.current = false;
    return result;
  }

  return <>
    <div className="heading">
      <span className="eyebrow">ADMINISTRACIÓN</span>
      <h1>Editar menú</h1>
      <p>Agrega productos, elige su categoría, cambia sus nombres y marca los agotados. Las comandas enviadas conservan el nombre original.</p>
    </div>
    {hasUnsavedChanges && <p className="draft-save-state" role="status">Tienes cambios del menú sin guardar.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.text}</p>}
    <section className="card">
      <h2>Nuevo producto</h2>
      <form className="table-controls" onSubmit={event => { event.preventDefault(); save(null, name, true, category); }}>
        <label>Nombre del producto<input value={name} onChange={event => setName(event.target.value)} maxLength={80} required /></label>
        <label>Categoría
          <select value={category} onChange={event => setCategory(event.target.value)}>
            {MENU_CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <button disabled={busy || !name.trim()} aria-busy={busyItem === 'new'}>
          {busyItem === 'new' ? 'Agregando…' : 'Agregar producto'}
        </button>
      </form>
    </section>
    <section className="card">
      <h2>Productos del menú</h2>
      {!dishes && <LoadingStatus>Cargando menú…</LoadingStatus>}
      {dishes?.length === 0 && <p>No hay productos registrados.</p>}
      {dishes?.map(dish => <DishRow key={dish.id} dish={dish} save={save} busy={busy}
        busyItem={busyItem} onDirtyChange={onDirtyChange} />)}
    </section>
  </>;
}
