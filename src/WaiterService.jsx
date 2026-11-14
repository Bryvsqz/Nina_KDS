import React, { useCallback, useState } from 'react';
import useTables from './useTables.js';
import OrderDraft from './Waiter.jsx';
import useServiceOrders from './useServiceOrders.js';
import PickupService from './PickupService.jsx';
import useHashNavigation from './useHashNavigation.js';
import LoadingStatus from './LoadingStatus.jsx';
import TableAccount from './TableAccount.jsx';

const labels = { free: 'Libre', occupied: 'Ocupada', ready: 'Por servir', paid: 'Pagada · por limpiar', unknown: 'Sin actualizar' };
const isWaiterRoute = value => ['tables', 'draft', 'service', 'pickup'].includes(value)
  || /^table:[0-9a-f-]{36}$/i.test(value);

export default function WaiterService({ supabase, userId, readOnly = false,
  selectedTableId, onSelectTable, onBackToTables }) {
  const [route, navigate] = useHashNavigation('waiter', 'tables', isWaiterRoute, !readOnly);
  const [readOnlySelectedId, setReadOnlySelectedId] = useState(null);
  const view = readOnly ? 'tables' : route.startsWith('table:') ? 'tables' : route;
  const selectedId = readOnly ? (selectedTableId ?? readOnlySelectedId) : route.startsWith('table:') ? route.slice(6) : null;
  const [tableSelection, setTableSelection] = useState(null);
  const { tables, connection: tableConnection, refresh } = useTables(supabase);
  const { orders, connection, busyOrder, actionMessage, runAction, isActionBusy } = useServiceOrders(supabase, 'waiter');
  const disabled = connection !== 'current' || busyOrder !== null;
  const refreshTables = useCallback(() => refresh(true), [refresh]);
  const selected = tables?.find(table => table.id === selectedId);
  const activeOrders = orders?.filter(order => order.status !== 'Entregada');
  const recentCompleted = orders?.filter(order => order.status === 'Entregada');
  const canCorrectCompleted = (order, table) => Boolean(table?.occupied &&
    (!order.bill_id || order.bill?.status === 'open') &&
    (!table.last_released_at || new Date(order.completed_at) > new Date(table.last_released_at)));
  const ordersForTable = new Map();
  const readyForTable = new Map();
  let readyCount = 0;
  for (const order of activeOrders ?? []) {
    const ready = order.order_items.reduce((total, item) => total + item.ready_quantity - item.delivered_quantity, 0);
    readyCount += ready;
    if (!ordersForTable.has(order.table_id)) ordersForTable.set(order.table_id, []);
    ordersForTable.get(order.table_id).push(order);
    readyForTable.set(order.table_id, (readyForTable.get(order.table_id) ?? 0) + ready);
  }

  function tableStatus(table) {
    if (!orders) return 'unknown';
    if (readyForTable.get(table.id) > 0) return 'ready';
    if (table.paid && table.occupied) return 'paid';
    if (table.occupied || ordersForTable.has(table.id)) return 'occupied';
    return 'free';
  }

  function openTable(table) {
    if (readOnly) {
      if (onSelectTable) onSelectTable(table.id);
      else setReadOnlySelectedId(table.id);
    }
    else navigate(`table:${table.id}`);
  }

  function backToTables() {
    if (readOnly) {
      if (onBackToTables) onBackToTables();
      else setReadOnlySelectedId(null);
    }
    else navigate('tables');
  }

  function renderTable(table) {
    const status = tableStatus(table);
    return <button key={table.id} className={`table-marker table-${status}`} onClick={() => openTable(table)}>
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
      undoAction: () => undoDelivery(order, item, delivered),
      updateOrders: current => current.map(entry => {
        if (entry.id !== order.id) return entry;
        const items = entry.order_items.map(line => line.id === item.id
          ? { ...line, delivered_quantity: Math.max(line.delivered_quantity, delivered) }
          : line);
        const completed = entry.status === 'Lista' && items.every(line => line.delivered_quantity === line.quantity);
        return { ...entry, order_items: items,
          status: completed ? 'Entregada' : entry.status,
          completed_at: completed ? new Date().toISOString() : entry.completed_at };
      }),
    });
  }

  function undoDelivery(order, item, expectedDelivered = item.delivered_quantity) {
    runAction(order.id, 'undo_deliver_portion', {
      p_item_id: item.id, p_expected_delivered: expectedDelivered,
    }, {
      successMessage: 'Corrección registrada. La porción volvió a estar pendiente de entrega.',
      updateOrders: current => current.map(entry => {
        if (entry.id !== order.id) return entry;
        return {
          ...entry,
          status: entry.status === 'Entregada' ? 'Lista' : entry.status,
          completed_at: entry.status === 'Entregada' ? null : entry.completed_at,
          order_items: entry.order_items.map(line => line.id === item.id
            ? { ...line, delivered_quantity: expectedDelivered - 1 } : line),
        };
      }),
    });
  }

  async function release() {
    if (!window.confirm(`¿${selected.name} ya está limpia y lista para recibir otros clientes?`)) return;
    if (await runAction(selected.id, 'release_table', { p_table_id: selected.id, p_visit_id: selected.visit_id ?? null }, {
      successMessage: `${selected.name} quedó libre.`,
    })) refreshTables();
  }

  const serviceVisible = readOnly ? Boolean(selected) : view === 'service' || (view === 'tables' && Boolean(selected));
  const visibleOrders = view === 'tables' && selected ? activeOrders && (ordersForTable.get(selected.id) ?? []) : activeOrders;
  const visibleCompleted = view === 'tables' && selected
    ? recentCompleted?.filter(order => order.table_id === selected.id) : recentCompleted;
  const releaseBlocked = Boolean(selected && (ordersForTable.has(selected.id)
    || (selected.billing_enabled && (selected.has_open_bill || !selected.visit_id))));

  return <>
    {!readOnly && <nav className="service-nav" aria-label="Vista de mesero">
      <button className={view === 'tables' ? undefined : 'secondary'} aria-pressed={view === 'tables'}
        onClick={backToTables}>Mesas</button>
      <button className={view === 'draft' ? undefined : 'secondary'} aria-pressed={view === 'draft'}
        onClick={() => navigate('draft')}>Nueva comanda</button>
      <button className={view === 'service' ? undefined : 'secondary'} aria-pressed={view === 'service'}
        onClick={() => navigate('service')}>Servicio <span aria-live="polite">· {readyCount} por recoger</span></button>
      <button className={view === 'pickup' ? undefined : 'secondary'} aria-pressed={view === 'pickup'}
        onClick={() => navigate('pickup')}>Para llevar</button>
    </nav>}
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
      {tableConnection === 'loading' && <LoadingStatus>Cargando mesas…</LoadingStatus>}
      {tables && <section className="card">
          <h2>Mesas activas</h2>
          {tables.length === 0 && <p>No hay mesas activas.</p>}
          <div className="tables-grid">
            {tables.map(renderTable)}
          </div>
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
          <button className="secondary" onClick={backToTables}>Volver a mesas</button>
          {!readOnly && <button disabled={tableConnection !== 'current'} onClick={() => {
            setTableSelection({ id: selected.id, last_released_at: selected.last_released_at });
            navigate('draft');
          }}>Nuevo pedido para esta mesa</button>}
          {!readOnly && tableStatus(selected) !== 'free' && <button className="secondary"
            disabled={disabled || tableConnection !== 'current' || releaseBlocked}
            aria-busy={isActionBusy(selected.id, 'release_table')}
            onClick={release}>{isActionBusy(selected.id, 'release_table') ? 'Liberando…' : 'Liberar mesa'}</button>}
        </div>
        {!readOnly && releaseBlocked && <p className="help-text">{selected.billing_enabled
          ? 'Podrás liberar la mesa cuando termines el servicio y cierres todas sus cuentas.'
          : 'Podrás liberar la mesa cuando no queden comandas pendientes de preparar o entregar.'}</p>}
      </div>}
      {view === 'tables' && selected && <TableAccount key={selected.id} supabase={supabase}
        tableId={selected.id} readOnly={readOnly} onChanged={refreshTables} />}
      {connection === 'stale' && <div className="notice warning" role="status">
        No se pudo actualizar el servicio. Los datos pueden estar desactualizados. Espera a que se recupere la conexión.
      </div>}
      {actionMessage && <div className={actionMessage.warning ? 'notice warning action-message' : 'notice success action-message'} role={actionMessage.warning ? 'alert' : 'status'}>
        {actionMessage.message}
        {actionMessage.undoAction && <button className="secondary" disabled={disabled} onClick={actionMessage.undoAction}>Deshacer</button>}
      </div>}
      {!orders && connection === 'loading' && <LoadingStatus>Cargando comandas…</LoadingStatus>}
      <div className="queue">
        {visibleOrders?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas activas.</section>}
        {visibleOrders?.map(order => <article className="card order" key={order.id}>
          <div className="order-head">
            <h2>{order.table_name}</h2>
            <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
          </div>
          <p className="muted order-meta">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
          <ul>{order.order_items.map(item => {
            const ready = item.ready_quantity - item.delivered_quantity;
            return <li key={item.id}>
              <b>{item.quantity} ×</b> {item.dish_name}
              {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
              <span className="portion-count">
                <strong>{ready} por recoger</strong> · {item.delivered_quantity} {item.delivered_quantity === 1 ? 'entregada' : 'entregadas'} · {item.quantity - item.ready_quantity} por preparar
              </span>
              {!readOnly && ready > 0 && <button className="portion-button" disabled={disabled}
                aria-busy={isActionBusy(order.id, 'deliver_portion', item.id)}
                aria-label={`${isActionBusy(order.id, 'deliver_portion', item.id) ? 'Entregando' : 'Entregar'} una porción de ${item.dish_name}, ${order.table_name}, comanda ${order.id.slice(0, 8)}`}
                onClick={() => deliver(order, item)}
              >{isActionBusy(order.id, 'deliver_portion', item.id) ? 'Entregando…' : 'Entregar 1 porción'}</button>}
              {!readOnly && item.delivered_quantity > 0 && <button className="secondary portion-button" disabled={disabled}
                aria-busy={isActionBusy(order.id, 'undo_deliver_portion', item.id)}
                aria-label={`${isActionBusy(order.id, 'undo_deliver_portion', item.id) ? 'Corrigiendo' : 'Corregir'} una entrega de ${item.dish_name}, ${order.table_name}, comanda ${order.id.slice(0, 8)}`}
                onClick={() => undoDelivery(order, item)}
              >{isActionBusy(order.id, 'undo_deliver_portion', item.id) ? 'Corrigiendo…' : 'Corregir 1 entrega'}</button>}
            </li>;
          })}</ul>
          {!readOnly && order.submitted_by === userId && order.status !== 'Lista' && <button className="secondary" disabled={disabled}
            aria-busy={isActionBusy(order.id, 'cancel_order')}
            onClick={() => cancel(order)}>{isActionBusy(order.id, 'cancel_order') ? 'Cancelando…' : 'Cancelar comanda'}</button>}
        </article>)}
      </div>
      {visibleCompleted?.length > 0 && <details className="ready-orders">
        <summary>Entregas recientes ({visibleCompleted.length})</summary>
        <p>Durante 10 minutos puedes corregir una entrega si la mesa sigue ocupada.</p>
        <div className="queue">{visibleCompleted.map(order => {
          const table = tables?.find(entry => entry.id === order.table_id);
          return <article className="card order" key={order.id}>
            <div className="order-head"><h2>{order.table_name}</h2><span className="badge preparing">Entregada</span></div>
            <p className="muted order-meta">#{order.id.slice(0, 8)}</p>
            <ul>{order.order_items.map(item => <li key={item.id}>
              <b>{item.quantity} ×</b> {item.dish_name} · {item.delivered_quantity} entregadas
              {!readOnly && canCorrectCompleted(order, table) && item.delivered_quantity > 0 && <button className="secondary portion-button" disabled={disabled}
                aria-busy={isActionBusy(order.id, 'undo_deliver_portion', item.id)}
                aria-label={`${isActionBusy(order.id, 'undo_deliver_portion', item.id) ? 'Corrigiendo' : 'Corregir'} una entrega de ${item.dish_name}, ${order.table_name}, comanda ${order.id.slice(0, 8)}`}
                onClick={() => undoDelivery(order, item)}>{isActionBusy(order.id, 'undo_deliver_portion', item.id) ? 'Corrigiendo…' : 'Corregir 1 entrega'}</button>}
            </li>)}</ul>
            {!readOnly && !canCorrectCompleted(order, table) && <p className="help-text">{order.bill?.status === 'paid'
              ? 'La cuenta ya fue pagada y no admite correcciones.' : 'La mesa ya fue liberada desde esta entrega; no se puede reabrir.'}</p>}
          </article>;
        })}</div>
      </details>}
    </section>
  </>;
}
