import React, { useCallback, useState } from 'react';
import useTables from './useTables.js';
import OrderDraft from './Waiter.jsx';
import useServiceOrders from './useServiceOrders.js';
import PickupService from './PickupService.jsx';

const labels = { free: 'Libre', occupied: 'Ocupada', ready: 'Por servir', unknown: 'Sin actualizar' };

export default function WaiterService({ supabase, userId, readOnly = false }) {
  const [view, setView] = useState('tables');
  const [selectedId, setSelectedId] = useState(null);
  const [tableSelection, setTableSelection] = useState(null);
  const { tables, connection: tableConnection, refresh } = useTables(supabase);
  const { orders, connection, busyOrder, actionMessage, runAction } = useServiceOrders(supabase, 'waiter');
  const disabled = connection !== 'current' || busyOrder !== null;
  const refreshTables = useCallback(() => refresh(true), [refresh]);
  const selected = tables?.find(table => table.id === selectedId);
  const ordersForTable = new Map();
  const readyForTable = new Map();
  let readyCount = 0;
  for (const order of orders ?? []) {
    const ready = order.order_items.reduce((total, item) => total + item.ready_quantity - item.delivered_quantity, 0);
    readyCount += ready;
    if (!ordersForTable.has(order.table_id)) ordersForTable.set(order.table_id, []);
    ordersForTable.get(order.table_id).push(order);
    readyForTable.set(order.table_id, (readyForTable.get(order.table_id) ?? 0) + ready);
  }

  function tableStatus(table) {
    if (!orders) return 'unknown';
    if (readyForTable.get(table.id) > 0) return 'ready';
    if (table.occupied || ordersForTable.has(table.id)) return 'occupied';
    return 'free';
  }

  function openTable(table) {
    setSelectedId(table.id);
    setView('tables');
  }

  function renderTable(table) {
    const status = tableStatus(table);
    return <button className={`table-marker table-${status}`} onClick={() => openTable(table)}>
      <strong>{table.name}</strong>
      <span>{labels[status]}</span>
    </button>;
  }

  function cancel(order) {
    const confirmed = window.confirm(`¿Cancelar la comanda #${order.id.slice(0, 8)} de ${order.table_name}? Se conservarán las entregas registradas.`);
    if (confirmed) runAction(order.id, 'cancel_order', { p_order_id: order.id }, {
      successMessage: 'Comanda cancelada. Se conservaron las entregas registradas.',
    });
  }

  function deliver(order, item) {
    const delivered = item.delivered_quantity + 1;
    runAction(order.id, 'deliver_portion', {
      p_item_id: item.id, p_expected_delivered: item.delivered_quantity,
    }, {
      successMessage: 'Entrega registrada.',
      updateOrders: current => current.flatMap(entry => {
        if (entry.id !== order.id) return [entry];
        const items = entry.order_items.map(line => line.id === item.id
          ? { ...line, delivered_quantity: Math.max(line.delivered_quantity, delivered) }
          : line);
        return items.some(line => line.delivered_quantity < line.quantity)
          ? [{ ...entry, order_items: items }]
          : [];
      }),
    });
  }

  async function release() {
    if (await runAction(selected.id, 'release_table', { p_table_id: selected.id }, {
      successMessage: `${selected.name} quedó libre.`,
    })) refreshTables();
  }

  const serviceVisible = view === 'service' || (view === 'tables' && Boolean(selected));
  const visibleOrders = view === 'tables' && selected ? orders && (ordersForTable.get(selected.id) ?? []) : orders;

  return <>
    <nav className="service-nav" aria-label={readOnly ? 'Vista de mesas' : 'Vista de mesero'}>
      <button className={view === 'tables' ? undefined : 'secondary'} aria-pressed={view === 'tables'}
        onClick={() => { setSelectedId(null); setView('tables'); }}>Mesas</button>
      {!readOnly && <button className={view === 'draft' ? undefined : 'secondary'} aria-pressed={view === 'draft'}
        onClick={() => setView('draft')}>Nueva comanda</button>
      }
      <button className={view === 'service' ? undefined : 'secondary'} aria-pressed={view === 'service'}
        onClick={() => setView('service')}>Servicio <span aria-live="polite">· {readyCount} por recoger</span></button>
      {!readOnly && <button className={view === 'pickup' ? undefined : 'secondary'} aria-pressed={view === 'pickup'}
        onClick={() => setView('pickup')}>Para llevar</button>}
    </nav>
    {!readOnly && <div hidden={view !== 'draft'}>
      <OrderDraft supabase={supabase} userId={userId} tableSelection={tableSelection} onConfirmed={refreshTables} />
    </div>}
    {!readOnly && view === 'pickup' && <PickupService supabase={supabase} />}
    {view === 'tables' && (tableConnection === 'stale' || connection === 'stale') &&
      <p className="notice warning" role="status">Las mesas pueden estar desactualizadas. Se sincronizarán al recuperar la conexión.</p>}
    {view === 'tables' && !selected && <>
      <div className="heading">
        <span className="eyebrow">{readOnly ? 'ADMINISTRACIÓN' : 'MESERO'}</span>
        <h1>Mesas</h1>
        <p>{readOnly ? 'Toca una mesa para ver su estado y sus comandas.' : 'Toca una mesa para ver sus comandas, tomar un pedido o liberarla.'}</p>
      </div>
      {tableConnection === 'loading' && <p role="status">Cargando mesas…</p>}
      {tables && <section className="card">
          <h2>Mesas activas</h2>
          {tables.length === 0 && <p>No hay mesas activas.</p>}
          {tables.map(table => <div className="table-row" key={table.id}>
            {renderTable(table)}
          </div>)}
        </section>}
    </>}
    <section hidden={!serviceVisible} aria-labelledby="service-heading">
      <div className="heading">
        <span className="eyebrow">{readOnly ? 'ADMINISTRACIÓN' : 'MESERO'}</span>
        <h1 id="service-heading">{view === 'tables' && selected ? selected.name : 'Servicio de mesa'}</h1>
        <p>{readOnly ? 'Consulta las comandas y las porciones pendientes de esta mesa.' : 'Registra una entrega por porción. La comanda se cierra con la última entrega.'}</p>
      </div>
      {view === 'tables' && selected && <div className="card">
        <p>Estado de la mesa <strong>{labels[tableStatus(selected)]}</strong></p>
        <div className="table-actions">
          <button className="secondary" onClick={() => setSelectedId(null)}>Volver a mesas</button>
          {!readOnly && <button disabled={tableConnection !== 'current'} onClick={() => {
            setTableSelection({ id: selected.id });
            setView('draft');
          }}>Nuevo pedido para esta mesa</button>}
          {!readOnly && tableStatus(selected) !== 'free' && <button className="secondary"
            disabled={disabled || tableConnection !== 'current'} onClick={release}>Liberar mesa</button>}
        </div>
      </div>}
      {connection === 'stale' && <div className="notice warning" role="status">
        No se pudo actualizar el servicio. Los datos pueden estar desactualizados. Espera a que se recupere la conexión.
      </div>}
      {actionMessage && <div className={actionMessage.warning ? 'notice warning' : 'notice'} role="status">{actionMessage.message}</div>}
      {!orders && connection === 'loading' && <p role="status">Cargando comandas…</p>}
      <div className="queue">
        {visibleOrders?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas activas.</section>}
        {visibleOrders?.map(order => <article className="card order" key={order.id}>
          <div className="order-head">
            <h2>{order.table_name}</h2>
            <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
          </div>
          <p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
          <ul>{order.order_items.filter(item => item.delivered_quantity < item.quantity).map(item => {
            const ready = item.ready_quantity - item.delivered_quantity;
            return <li key={item.id}>
              <b>{item.quantity} ×</b> {item.dish_name}
              {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
              <span className="portion-count">
                <strong>{ready} por recoger</strong> · {item.delivered_quantity} {item.delivered_quantity === 1 ? 'entregada' : 'entregadas'} · {item.quantity - item.ready_quantity} por preparar
              </span>
              {!readOnly && ready > 0 && <button className="portion-button" disabled={disabled}
                onClick={() => deliver(order, item)}
              >Entregar 1 porción</button>}
            </li>;
          })}</ul>
          {!readOnly && order.submitted_by === userId && order.status !== 'Lista' && <button className="secondary" disabled={disabled}
            onClick={() => cancel(order)}>Cancelar comanda</button>}
        </article>)}
      </div>
    </section>
  </>;
}
