import React, { useCallback, useEffect, useState } from 'react';

function DishRow({ dish, save, busy }) {
  const [name, setName] = useState(dish.name);
  const [available, setAvailable] = useState(dish.available);

  useEffect(() => { setName(dish.name); setAvailable(dish.available); }, [dish.name, dish.available]);

  return <form className="table-row menu-row" onSubmit={event => {
    event.preventDefault();
    save(dish.id, name, available);
  }}>
    <label>Plato
      <input value={name} onChange={event => setName(event.target.value)} maxLength={80} required />
    </label>
    <label>Estado
      <select value={String(available)} onChange={event => setAvailable(event.target.value === 'true')}>
        <option value="true">Disponible</option>
        <option value="false">Agotado</option>
      </select>
    </label>
    <button disabled={busy || !name.trim() || (name.trim() === dish.name && available === dish.available)}>Guardar</button>
  </form>;
}

export default function MenuManager({ supabase }) {
  const [dishes, setDishes] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from('dishes').select('id,name,available')
      .order('name').abortSignal(AbortSignal.timeout(8000));
    if (error) {
      setNotice({ warning: true, text: 'No se pudo actualizar el menú. Revisa la conexión.' });
      return false;
    }
    setDishes(data);
    return true;
  }, [supabase]);

  useEffect(() => { refresh(); }, [refresh]);

  async function save(id, dishName, available) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const { error } = await supabase.rpc('save_dish', {
      p_id: id, p_name: dishName, p_available: available,
    }).abortSignal(AbortSignal.timeout(8000));
    if (error) setNotice({ warning: true, text: error.code === 'KD001' || error.code === '42501'
      ? error.message : 'No se confirmó el cambio. Actualiza el menú antes de repetirlo.' });
    else {
      if (!id) setName('');
      if (await refresh()) setNotice({ text: 'Menú actualizado.' });
    }
    setBusy(false);
  }

  return <>
    <div className="heading">
      <span className="eyebrow">ADMINISTRACIÓN</span>
      <h1>Editar menú</h1>
      <p>Agrega platos, cambia sus nombres y marca los agotados. Las comandas enviadas conservan el nombre original.</p>
    </div>
    {notice && <p className={notice.warning ? 'notice warning' : 'notice'} role="status">{notice.text}</p>}
    <section className="card">
      <h2>Nuevo plato</h2>
      <form className="table-controls" onSubmit={event => { event.preventDefault(); save(null, name, true); }}>
        <label>Nombre del plato<input value={name} onChange={event => setName(event.target.value)} maxLength={80} required /></label>
        <button disabled={busy || !name.trim()}>Agregar plato</button>
      </form>
    </section>
    <section className="card">
      <h2>Platos del menú</h2>
      {!dishes && <p role="status">Cargando menú…</p>}
      {dishes?.length === 0 && <p>No hay platos registrados.</p>}
      {dishes?.map(dish => <DishRow key={dish.id} dish={dish} save={save} busy={busy} />)}
    </section>
  </>;
}
