import React, { useCallback, useEffect, useRef, useState } from 'react';
import LoadingStatus from './LoadingStatus.jsx';
import OrderCard, { orderDestination, useOrderClock } from './OrderCard.jsx';
import { countReadyOrders, ordersForDispatch } from './orderViews.js';
import TableAccount from './TableAccount.jsx';
import OrderDraft from './Waiter.jsx';
import useHashNavigation from './useHashNavigation.js';
import useServiceOrders from './useServiceOrders.js';
import useTables from './useTables.js';

const tableStatuses = { free: 'Libre', pending: 'Pendiente', ready: 'Por servir', attended: 'Atendida' };
const tableRoute = /^(?:dispatch|table):([0-9a-f-]{36})$/i;
const isWaiterRoute = value => ['tables', 'draft', 'dispatch', 'service', 'pickup'].includes(value) || tableRoute.test(value);

function filterOrders(orders, filter) {
  if (filter === 'all') return orders;
  if (filter === 'pickup') return orders.filter(order => order.type === 'pickup');
  return orders.filter(order => order.tableId === filter);
}

function tableStatus(table) {
  if (Object.hasOwn(tableStatuses, table.service_status)) return table.service_status;
  return table.occupied ? 'pending' : 'free';
}

function Salon({ tables, onDispatch, onAccount, connection }) {
  const counts = { free: 0, pending: 0, ready: 0, attended: 0 };
  for (const table of tables ?? []) counts[tableStatus(table)] += 1;

  return <>
    <div className="heading"><h1>Mesas</h1></div>
    {connection === 'loading' && <LoadingStatus>Cargando mesas…</LoadingStatus>}
    {tables?.length === 0 && <p className="card empty">No hay mesas activas.</p>}
    {tables?.length > 0 && <>
      <dl className="status-overview" aria-label="Resumen del salón">
        {Object.entries(tableStatuses).map(([status, label]) => <div key={status} className={`table-status-${status}`}>
          <dt>{label}</dt><dd>{counts[status]}</dd>
        </div>)}
      </dl>
      <div className="tables-grid">
        {tables.map(table => {
          const status = tableStatus(table);
          return <article key={table.id} className={`card table-card table-status-${status}`}>
            <div className="table-card-head">
              <h2>{table.name}</h2><span className="table-status">{tableStatuses[status]}</span>
            </div>
            {(table.zone || table.capacity) && <div className="table-details">
              {table.zone && <span className="table-zone">{table.zone}</span>}
              {table.capacity && <span className="table-capacity">{table.capacity} personas</span>}
            </div>}
            <div className="table-card-actions">
              <button className="secondary" aria-label={`Despacho de ${table.name}`} onClick={() => onDispatch(table.id)}>Despacho</button>
              <button aria-label={`Cuenta de ${table.name}`} onClick={event => onAccount(table, event.currentTarget)}>Cuenta</button>
            </div>
          </article>;
        })}
      </div>
    </>}
  </>;
}

function canCorrectDelivery(order, table) {
  return order.type === 'table' && table?.occupied && order.billStatus === 'open' && Boolean(order.completedAt)
    && (!table.last_released_at || new Date(order.completedAt) > new Date(table.last_released_at));
}

export default function WaiterService({ supabase, orderGateway, userId, readOnly = false,
  selectedTableId, onSelectTable, onBackToTables }) {
  const [route, navigate] = useHashNavigation('waiter', 'tables', isWaiterRoute, !readOnly);
  const [readOnlySelectedId, setReadOnlySelectedId] = useState(null);
  const [tableSelection, setTableSelection] = useState(null);
  const [accountDialog, setAccountDialog] = useState(null);
  const selectedId = readOnly ? selectedTableId ?? readOnlySelectedId : route.match(tableRoute)?.[1];
  const view = readOnly ? (selectedId ? 'dispatch' : 'tables') : ['tables', 'draft'].includes(route) ? route : 'dispatch';
  const filter = selectedId ?? (route === 'pickup' && !readOnly ? 'pickup' : 'all');
  const activeView = useRef(view);
  const { tables, connection: tableConnection, refresh } = useTables(supabase);
  const { orders, connection, busyOrder, actionMessage, transition, isActionBusy,
    refresh: refreshOrders } = useServiceOrders(orderGateway, 'waiter');
  const now = useOrderClock();
  const refreshTables = useCallback(() => refresh(true), [refresh]);
  const selected = tables?.find(table => table.id === selectedId);
  const activeOrders = ordersForDispatch(orders) ?? [];
  const visibleOrders = filterOrders(activeOrders, filter);
  const completedOrders = orders?.filter(order => order.status === 'Entregada') ?? [];
  const visibleCompleted = filterOrders(completedOrders, filter);
  const readyCount = countReadyOrders(activeOrders);
  const visibleReadyCount = countReadyOrders(visibleOrders);
  const disabled = connection !== 'current' || busyOrder != null;

  useEffect(() => {
    activeView.current = view;
  }, [view]);

  function openDispatch(id) {
    if (readOnly) {
      if (onSelectTable) onSelectTable(id);
      else setReadOnlySelectedId(id);
    } else navigate(`dispatch:${id}`);
  }

  function backToTables() {
    if (readOnly) {
      if (onBackToTables) onBackToTables();
      else setReadOnlySelectedId(null);
    } else navigate('tables');
  }

  function openAccount(table, opener) {
    setAccountDialog({ table, opener });
  }

  function openDraft(table) {
    setTableSelection({ id: table.id, last_released_at: table.last_released_at });
    navigate('draft');
  }

  const draftConfirmed = useCallback(({ tableId, destination }) => {
    refreshTables();
    refreshOrders();
    if (activeView.current === 'draft') navigate(destination === 'table' ? `dispatch:${tableId}` : 'pickup');
  }, [navigate, refreshOrders, refreshTables]);

  async function applyTransition(order, action, successMessage) {
    if (await transition(order, action, { successMessage })) refreshTables();
  }

  function dispatchActions(order) {
    if (readOnly) return null;
    const isPickup = order.type === 'pickup';
    if (order.status === 'Lista') {
      const busy = isActionBusy(order.id, 'deliver');
      return <button className="dispatch-action" disabled={disabled} aria-busy={busy}
        aria-label={`${isPickup ? 'Confirmar retiro' : 'Entregar comanda'} de ${orderDestination(order)}, #${order.id.slice(0, 8)}`}
        onClick={() => {
          if (isPickup && !window.confirm(`¿Confirmar el retiro de ${order.pickupReference}?`)) return;
          applyTransition(order, 'deliver', isPickup ? 'Retiro confirmado.' : 'Comanda entregada.');
        }}>{busy ? 'Registrando…' : isPickup ? 'Confirmar retiro' : 'Entregar comanda'}</button>;
    }
    if (!['Pendiente', 'En preparación'].includes(order.status)) return null;
    return <div className="dispatch-actions">
      <p className="help-text">Esperando a cocina</p>
      {order.submittedBy === userId && <button className="secondary" disabled={disabled}
        aria-busy={isActionBusy(order.id, 'cancel')} onClick={() => {
          if (window.confirm(`¿Cancelar la comanda #${order.id.slice(0, 8)} de ${orderDestination(order)}?`)) {
            applyTransition(order, 'cancel', 'Comanda cancelada.');
          }
        }}>{isActionBusy(order.id, 'cancel') ? 'Cancelando…' : 'Cancelar comanda'}</button>}
    </div>;
  }

  return <>
    {!readOnly && <nav className="waiter-nav" aria-label="Vista de mesero">
      <button className="waiter-nav-item" aria-pressed={view === 'tables'} onClick={backToTables}>Mesas</button>
      <button className="waiter-nav-item waiter-nav-new" aria-pressed={view === 'draft'} onClick={() => navigate('draft')}>
        <span aria-hidden="true" className="waiter-nav-plus">+</span>Nueva comanda
      </button>
      <button className="waiter-nav-item" aria-pressed={view === 'dispatch'} aria-label="Despacho" onClick={() => navigate('dispatch')}>
        Despacho <span className="waiter-nav-count" aria-hidden="true">{readyCount}</span>
      </button>
    </nav>}
    {!readOnly && <div hidden={view !== 'draft'}>
      <OrderDraft supabase={supabase} userId={userId} tableSelection={tableSelection} onConfirmed={draftConfirmed} />
    </div>}
    {view === 'tables' && <>
      {tableConnection === 'stale' &&
        <p className="notice warning" role="status">Las mesas pueden estar desactualizadas. Se sincronizarán al recuperar la conexión.</p>}
      <Salon tables={tables} onDispatch={openDispatch} onAccount={openAccount} connection={tableConnection} />
    </>}
    {view === 'dispatch' && <section aria-labelledby="dispatch-heading">
      <div className="heading">
        <h1 id="dispatch-heading">Despacho</h1>
        {orders && <p aria-live="polite">
          {visibleOrders.length} {visibleOrders.length === 1 ? 'comanda activa' : 'comandas activas'} · {visibleReadyCount} {visibleReadyCount === 1 ? 'lista' : 'listas'}
        </p>}
      </div>
      <div className="dispatch-filter">
        {!readOnly && <label>Destino
          <select value={filter} onChange={event => {
            const value = event.target.value;
            if (value === 'all') navigate('dispatch');
            else if (value === 'pickup') navigate('pickup');
            else openDispatch(value);
          }}>
            <option value="all">Todos los destinos</option>
            <option value="pickup">Para llevar</option>
            {selectedId && !selected && <option value={selectedId}>Mesa no disponible</option>}
            {tables?.map(table => <option key={table.id} value={table.id}>{table.name}</option>)}
          </select>
        </label>}
        {readOnly && <button className="secondary" onClick={backToTables}>Volver a mesas</button>}
        {selected && <div className="table-card-actions">
          {!readOnly && <button className="secondary" disabled={tableConnection !== 'current'} onClick={() => openDraft(selected)}>
            Nuevo pedido para esta mesa
          </button>}
          <button aria-label={`Cuenta de ${selected.name}`} onClick={event => openAccount(selected, event.currentTarget)}>Cuenta</button>
        </div>}
      </div>
      {connection === 'stale' &&
        <p className="notice warning" role="status">El despacho está desactualizado. Espera a que se recupere la conexión.</p>}
      {actionMessage && <p className={actionMessage.warning ? 'notice warning' : 'notice success'}
        role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
      {!orders && connection === 'loading' && <LoadingStatus>Cargando comandas…</LoadingStatus>}
      {visibleOrders.length === 0 && connection === 'current' && <p className="card empty">No hay comandas activas.</p>}
      <div className="queue dispatch-queue">
        {visibleOrders.map(order => <OrderCard order={order} now={now} key={order.id}>{dispatchActions(order)}</OrderCard>)}
      </div>
      {visibleCompleted.length > 0 && <details className="ready-orders dispatch-history">
        <summary>Entregas ({visibleCompleted.length})</summary>
        <div className="queue dispatch-queue">{visibleCompleted.map(order =>
          <OrderCard order={order} key={order.id} now={now}>
            {!readOnly && canCorrectDelivery(order, tables?.find(table => table.id === order.tableId)) &&
              <button className="secondary" disabled={disabled}
                aria-busy={isActionBusy(order.id, 'undo_delivery')}
                onClick={() => applyTransition(order, 'undo_delivery', 'Entrega corregida. La comanda volvió a despacho.')}>
                {isActionBusy(order.id, 'undo_delivery') ? 'Corrigiendo…' : 'Corregir entrega'}
              </button>}
          </OrderCard>)}</div>
      </details>}
    </section>}
    {accountDialog && <TableAccount key={accountDialog.table.id} supabase={supabase} table={accountDialog.table}
      opener={accountDialog.opener} readOnly={readOnly} onChanged={refreshTables} onClose={() => setAccountDialog(null)} />}
  </>;
}
