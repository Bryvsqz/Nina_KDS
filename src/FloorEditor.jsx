import React, { useRef, useState } from 'react';
import FloorPlan, { useFloorPlan } from './FloorPlan.jsx';

function moveWall(wall, point) {
  const dx = Math.round(point.x - (wall.x1 + wall.x2) / 2);
  const dy = Math.round(point.y - (wall.y1 + wall.y2) / 2);
  const x = Math.max(-Math.min(wall.x1, wall.x2), Math.min(dx, 1000 - Math.max(wall.x1, wall.x2)));
  const y = Math.max(-Math.min(wall.y1, wall.y2), Math.min(dy, 1000 - Math.max(wall.y1, wall.y2)));
  return { x1: wall.x1 + x, y1: wall.y1 + y, x2: wall.x2 + x, y2: wall.y2 + y };
}

export default function FloorEditor({ supabase }) {
  const { plan, connection, refresh } = useFloorPlan(supabase);
  const [draft, setDraft] = useState(null);
  const [tool, setTool] = useState(null);
  const [firstPoint, setFirstPoint] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const writing = useRef(false);
  const canvas = useRef(null);
  const walls = draft?.walls ?? plan?.walls ?? [];
  const tables = plan?.tables.map(table => ({ ...table, ...draft?.positions[table.id] })) ?? [];
  const editable = connection === 'current' && !busy;
  const conflicted = draft && draft.version !== plan.version;

  function selectTool(next) {
    setTool(next);
    setFirstPoint(null);
    if (next?.type === 'wall' || next?.type === 'table') canvas.current?.scrollIntoView({ block: 'center' });
  }

  function edit(changes) {
    setDraft(current => ({
      ...(current ?? { version: plan.version, walls: plan.walls, positions: {} }),
      ...changes,
    }));
  }

  function place(point) {
    if (!editable || conflicted) return;
    if (tool.type === 'table') {
      edit({ positions: { ...draft?.positions, [tool.id]: point } });
    } else if (tool.type === 'wall') {
      edit({ walls: walls.map((wall, index) => index === tool.index ? moveWall(wall, point) : wall) });
    } else if (!firstPoint) {
      setFirstPoint(point);
    } else if (firstPoint.x !== point.x || firstPoint.y !== point.y) {
      edit({ walls: [...walls, { x1: firstPoint.x, y1: firstPoint.y, x2: point.x, y2: point.y }] });
      if (walls.length === 199) selectTool(null);
      else setFirstPoint(null);
    }
  }

  async function write(rpc, args, message) {
    if (!editable || writing.current) return false;
    writing.current = true;
    setBusy(true);
    setNotice(null);
    const { error } = await supabase.rpc(rpc, args).abortSignal(AbortSignal.timeout(8000));
    await refresh(true);
    if (error) {
      setNotice({
        warning: true,
        text: ['KD001', '42501'].includes(error.code) ? error.message
          : 'No se confirmó el cambio. Revisa el croquis guardado antes de repetirlo.',
      });
    } else {
      setNotice({ text: message });
      setDraft(null);
      selectTool(null);
    }
    setBusy(false);
    writing.current = false;
    return !error;
  }

  function save() {
    write('save_floor_plan', {
      p_version: draft.version, p_walls: draft.walls,
      p_positions: Object.entries(draft.positions).map(([table_id, point]) => ({ table_id, ...point })),
    }, 'Croquis guardado.');
  }

  return <>
    <div className="heading">
      <span className="eyebrow">ADMINISTRACIÓN</span>
      <h1>Editar salón</h1>
      <p>Dibuja paredes y ubica las mesas. Guarda el croquis para que aparezca en la vista del mesero.</p>
    </div>
    {connection === 'loading' && <p role="status">Cargando croquis…</p>}
    {connection === 'stale' && <p className="notice warning" role="status">No se pudo actualizar el croquis. Revisa la conexión.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice'} role="status">{notice.text}</p>}
    {conflicted && <p className="notice warning" role="status">El croquis cambió en otro dispositivo. Descarta tus cambios para ver la versión guardada.</p>}
    {plan && <>
      <section className="card">
        <div className="service-nav">
          <button className={tool?.type === 'draw' ? undefined : 'secondary'} aria-pressed={tool?.type === 'draw'}
            disabled={!editable || conflicted || walls.length >= 200} onClick={() => selectTool({ type: 'draw' })}>Dibujar línea</button>
          <button disabled={!editable || !draft || conflicted || Boolean(firstPoint)} onClick={save}>Guardar croquis</button>
          {(draft || tool) && <button className="secondary" disabled={busy} onClick={() => {
            setDraft(null);
            selectTool(null);
            setNotice(null);
          }}>Descartar cambios</button>}
        </div>
        <p className="muted" role="status">{tool?.type === 'draw'
          ? firstPoint ? 'Toca el final de la línea.' : 'Toca el inicio de la línea.'
          : tool?.type === 'wall' ? 'Toca dónde quieres dejar el centro de la línea.'
          : tool?.type === 'table' ? `Toca la nueva ubicación de ${tables.find(table => table.id === tool.id)?.name ?? 'la mesa'}.`
          : 'Selecciona una herramienta, una línea o una mesa.'}</p>
        <div ref={canvas}>
          <FloorPlan walls={walls} tables={tables} firstPoint={firstPoint} selectedWall={tool?.index}
            onPoint={tool && editable && !conflicted ? place : undefined}
            renderTable={table => <span className="table-marker">{table.name}</span>} />
        </div>
        {walls.length > 0 && <div className="floor-controls">
          <label>Línea para mover o borrar
            <select value={tool?.type === 'wall' ? tool.index : ''} disabled={!editable || conflicted}
              onChange={event => selectTool(event.target.value === '' ? null : { type: 'wall', index: Number(event.target.value) })}>
              <option value="">Seleccionar línea</option>
              {walls.map((_wall, index) => <option key={index} value={index}>Línea {index + 1}</option>)}
            </select>
          </label>
          {tool?.type === 'wall' && <button className="secondary" disabled={!editable || conflicted} onClick={() => {
            edit({ walls: walls.filter((_wall, index) => index !== tool.index) });
            selectTool(null);
          }}>Borrar línea</button>}
        </div>}
      </section>
      <section className="card">
        <h2>Mesas del salón</h2>
        {draft && <p className="muted">Guarda o descarta los cambios del croquis antes de crear o retirar mesas.</p>}
        <form className="floor-controls" onSubmit={async event => {
          event.preventDefault();
          if (!draft && await write('create_table', { p_name: name }, 'Mesa creada. Ya puedes ubicarla.')) setName('');
        }}>
          <label>Nombre o número de mesa
            <input value={name} onChange={event => setName(event.target.value)} maxLength={40} required />
          </label>
          <button disabled={!editable || Boolean(draft) || !name.trim()}>Crear mesa</button>
        </form>
        {tables.map(table => <div className="floor-table-row" key={table.id}>
          <span><strong>{table.name}</strong><br />{table.occupied ? 'Ocupada' : 'Libre'} · {table.x === null ? 'Sin ubicar' : 'Ubicada'}
            {table.occupied && <><br /><small>Libera la mesa desde la cuenta de mesero para retirarla.</small></>}
          </span>
          <div className="floor-actions">
            <button className="secondary" aria-pressed={tool?.type === 'table' && tool.id === table.id}
              disabled={!editable || conflicted} onClick={() => selectTool({ type: 'table', id: table.id })}>
              {table.x === null ? 'Ubicar' : 'Mover'}<span className="sr-only"> {table.name}</span>
            </button>
            <button className="secondary" disabled={!editable || Boolean(draft) || table.occupied} onClick={() => {
              if (window.confirm(`¿Retirar ${table.name} del salón?`)) {
                write('retire_table', { p_table_id: table.id }, 'Mesa retirada.');
              }
            }}>Retirar<span className="sr-only"> {table.name}</span></button>
          </div>
        </div>)}
      </section>
    </>}
  </>;
}
