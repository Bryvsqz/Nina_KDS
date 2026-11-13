import React, { useRef, useState } from 'react';
import useTables from './useTables.js';

export default function TableManager({ supabase }) {
  const { tables, connection, refresh } = useTables(supabase);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const writing = useRef(false);
  const editable = connection === 'current' && !busy;

  async function write(rpc, args, message) {
    if (!editable || writing.current) return false;
    writing.current = true;
    setBusy(true);
    setNotice(null);
    const { error } = await supabase.rpc(rpc, args).abortSignal(AbortSignal.timeout(8000));
    await refresh(true);
    setNotice(error ? {
      warning: true,
      text: ['KD001', '42501'].includes(error.code) ? error.message
        : 'No se confirmó el cambio. Revisa la lista de mesas antes de repetirlo.',
    } : { text: message });
    setBusy(false);
    writing.current = false;
    return !error;
  }

  return <>
    <div className="heading">
      <span className="eyebrow">ADMINISTRACIÓN</span>
      <h1>Administrar mesas</h1>
      <p>Crea o retira mesas. Los meseros las verán por número.</p>
    </div>
    {connection === 'loading' && <p role="status">Cargando mesas…</p>}
    {connection === 'stale' && <p className="notice warning" role="status">No se pudo actualizar la lista de mesas. Revisa la conexión.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice'} role="status">{notice.text}</p>}
    {tables && <section className="card">
      <h2>Mesas activas</h2>
      <form className="table-controls" onSubmit={async event => {
        event.preventDefault();
        if (await write('create_table', { p_name: name }, 'Mesa creada.')) setName('');
      }}>
        <label>Nombre o número de mesa
          <input value={name} onChange={event => setName(event.target.value)} maxLength={40} required />
        </label>
        <button disabled={!editable || !name.trim()}>Crear mesa</button>
      </form>
      {tables.length === 0 && <p>No hay mesas activas.</p>}
      {tables.map(table => <div className="table-row" key={table.id}>
        <span><strong>{table.name}</strong><br />{table.occupied ? 'Ocupada' : 'Libre'}
          {table.occupied && <><br /><small>Libera la mesa desde la cuenta de mesero para retirarla.</small></>}
        </span>
        <button className="secondary" disabled={!editable || table.occupied} onClick={() => {
          if (window.confirm(`¿Retirar ${table.name} de la lista de mesas?`)) {
            write('retire_table', { p_table_id: table.id }, 'Mesa retirada.');
          }
        }}>Retirar<span className="sr-only"> {table.name}</span></button>
      </div>)}
    </section>}
  </>;
}
