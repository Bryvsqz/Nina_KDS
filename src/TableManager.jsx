import React, { useRef, useState } from 'react';
import useTables from './useTables.js';
import LoadingStatus from './LoadingStatus.jsx';

const tableLabels = { free: 'Libre', pending: 'Pendiente', ready: 'Por servir', attended: 'Atendida' };

function TableDetailsForm({ table, editable, saving, onSave, onCancel }) {
  const [editedName, setName] = useState(null);
  const [zone, setZone] = useState(table?.zone ?? '');
  const [capacity, setCapacity] = useState(table?.capacity ?? '');
  const name = table?.occupied ? table.name : (editedName ?? table?.name ?? '');
  const capacityValue = capacity === '' ? null : Number(capacity);
  const validCapacity = capacityValue === null || (Number.isInteger(capacityValue) && capacityValue >= 1 && capacityValue <= 32767);

  async function submit(event) {
    event.preventDefault();
    if (!validCapacity) return;
    const saved = await onSave({ p_table_id: table?.id ?? null, p_name: name.trim(),
      p_zone: zone.trim() || null, p_capacity: capacityValue });
    if (saved && !table) {
      setName(null);
      setZone('');
      setCapacity('');
    }
  }

  return <form className="table-controls admin-table-editor" onSubmit={submit}>
    <label>Nombre o número de mesa
      <input value={name} onChange={event => setName(event.target.value)} maxLength={40}
        disabled={!editable || Boolean(table?.occupied)} required />
    </label>
    <label>Zona <span className="muted">(opcional)</span>
      <input value={zone} onChange={event => setZone(event.target.value)} maxLength={60} disabled={!editable} />
    </label>
    <label>Capacidad <span className="muted">(opcional)</span>
      <input type="number" min={1} max={32767} step={1} value={capacity} disabled={!editable}
        onChange={event => setCapacity(event.target.value)} />
    </label>
    <button disabled={!editable || !name.trim() || !validCapacity} aria-busy={saving}>
      {saving ? 'Guardando…' : table ? 'Guardar mesa' : 'Crear mesa'}
    </button>
    {onCancel && <button type="button" className="secondary" disabled={saving} onClick={onCancel}>Cancelar</button>}
  </form>;
}

export default function TableManager({ supabase }) {
  const { tables, connection, refresh } = useTables(supabase);
  const [editing, setEditing] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const [notice, setNotice] = useState(null);
  const writing = useRef(false);
  const editable = connection === 'current' && busyAction === null;

  async function write(rpc, args, message) {
    if (!editable || writing.current || !navigator.onLine) return false;
    writing.current = true;
    setBusyAction(`${rpc}:${args.p_table_id ?? 'new'}`);
    setNotice(null);
    const unconfirmed = 'No se confirmó el cambio. Revisa la lista de mesas antes de repetirlo.';
    try {
      const { error } = await supabase.rpc(rpc, args).abortSignal(AbortSignal.timeout(8000));
      await refresh(true);
      setNotice(error ? {
        warning: true,
        text: ['KD001', '42501'].includes(error.code) ? error.message
          : unconfirmed,
      } : { text: message });
      return !error;
    } catch {
      setNotice({ warning: true, text: unconfirmed });
      return false;
    } finally {
      setBusyAction(null);
      writing.current = false;
    }
  }

  async function saveTable(args) {
    const saved = await write('save_table_details', args, args.p_table_id ? 'Cambios guardados.' : 'Mesa creada.');
    if (saved && args.p_table_id) setEditing(null);
    return saved;
  }

  function retire(table) {
    if (window.confirm(`¿Retirar ${table.name} de la lista de mesas?`)) {
      write('retire_table', { p_table_id: table.id }, 'Mesa retirada.');
    }
  }

  return <>
    <div className="sr-only">
      <h1>Administrar mesas</h1>
    </div>
    {connection === 'loading' && <LoadingStatus>Cargando mesas…</LoadingStatus>}
    {connection === 'stale' && <p className="notice warning" role="status">No se pudo actualizar la lista de mesas. Revisa la conexión.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.text}</p>}
    {tables && <>
      <section className="admin-table-list">
        <div className="card admin-capacity"><h2>Capacidad Total de Salón</h2>
          <span>{tables.length} Mesas / {tables.reduce((sum, table) => sum + (table.capacity ?? 0), 0)} Pax</span>
          <progress max={Math.max(1, tables.length)} value={tables.filter(table => table.occupied).length} aria-label="Mesas ocupadas" />
        </div>
        {tables.length === 0 && <p>No hay mesas activas.</p>}
        {tables.map(table => {
          const status = table.service_status ?? (table.occupied ? 'pending' : 'free');
          const details = [table.zone, table.capacity && `Capacidad: ${table.capacity} ${table.capacity === 1 ? 'persona' : 'personas'}`].filter(Boolean);
          const retiring = busyAction === `retire_table:${table.id}`;
          return <div className="card admin-table-entry" key={table.id}>
            <div className="table-row">
              <div>
                <strong className="money">{table.name}</strong>
                {details.length > 0 && <div className="muted">{details.join(' · ')}</div>}
              </div>
              <div className="table-actions">
                <span className={`badge table-${status}`}>{tableLabels[status] ?? 'Pendiente'}</span>
                <button className="secondary" disabled={!editable || editing === table.id}
                  onClick={() => setEditing(table.id)}>Editar<span className="sr-only"> {table.name}</span></button>
                <button className="secondary" disabled={!editable || table.occupied} aria-busy={retiring}
                  onClick={() => retire(table)}>{retiring ? 'Retirando…' : 'Retirar'}<span className="sr-only"> {table.name}</span></button>
              </div>
            </div>
            {editing === table.id && <TableDetailsForm table={table} editable={editable}
              saving={busyAction === `save_table_details:${table.id}`} onSave={saveTable} onCancel={() => setEditing(null)} />}
          </div>;
        })}
      </section>
      <section className="card admin-create-table">
        <h2>Nueva mesa</h2>
        <TableDetailsForm editable={editable} saving={busyAction === 'save_table_details:new'} onSave={saveTable} />
      </section>
    </>}
  </>;
}
