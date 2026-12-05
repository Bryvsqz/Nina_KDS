import React, { useCallback, useEffect, useRef, useState } from 'react';
import LoadingStatus from './LoadingStatus.jsx';
import OrderCard, { orderDestination, useOrderClock } from './OrderCard.jsx';
import { countReadyOrders, ordersForDispatch } from './orderViews.js';
import TableAccount from './TableAccount.jsx';
import OrderDraft from './Waiter.jsx';
import useHashNavigation from './useHashNavigation.js';
import useServiceOrders from './useServiceOrders.js';
import useTables from './useTables.js';
import Icon from './Icon.jsx';
import Kitchen from './Kitchen.jsx';
import { estimateTotal, formatMoney } from './money.js';

const tableStatuses = { free: 'Libre', pending: 'Pendiente', ready: 'Por servir', attended: 'Atendida' };
const tableRoute = /^(?:dispatch|table):([0-9a-f-]{36})$/i;
const isWaiterRoute = value => ['tables', 'draft', 'dispatch', 'service', 'pickup'].includes(value) || tableRoute.test(value);
const isAdminRoute = value => isWaiterRoute(value) || ['kitchen', 'settings', 'menu', 'sales'].includes(value) || /^service:table:[0-9a-f-]{36}$/i.test(value);

function filterOrders(orders, filter) {
  if (filter === 'all') return orders;
  if (filter === 'pickup') return orders.filter(order => order.type === 'pickup');
  return orders.filter(order => order.tableId === filter);
}

function tableStatus(table) {
  if (Object.hasOwn(tableStatuses, table.service_status)) return table.service_status;
  return table.occupied ? 'pending' : 'free';
}

function Salon({ tables, orders, now, onDispatch, onAccount, connection }) {
  const counts = { free: 0, pending: 0, ready: 0, attended: 0 };
  for (const table of tables ?? []) counts[tableStatus(table)] += 1;

  return <>
    <div className="heading salon-heading"><h1 aria-label="Mesas">Mesas &amp; Salón</h1>
      <p>Toca una mesa para filtrar su despacho o ver su cuenta</p>
      {tables?.length > 0 && <dl className="status-overview" aria-label="Resumen del salón">
        {Object.entries(tableStatuses).map(([status, label]) => <div key={status} className={`table-status-${status}`}>
          <dt>{status === 'free' ? 'Libres' : label}</dt><dd>{counts[status]}</dd>
        </div>)}
      </dl>}
    </div>
    {connection === 'loading' && <LoadingStatus>Cargando mesas…</LoadingStatus>}
    {tables?.length === 0 && <p className="card empty">No hay mesas activas.</p>}
    {tables?.length > 0 && <>
      <div className="tables-grid">
        {tables.map(table => {
          const status = tableStatus(table);
          const lines = table.occupied ? (orders ?? []).filter(order => order.tableId === table.id && order.billStatus === 'open').flatMap(order => order.items) : [];
          const count = lines.reduce((sum, item) => sum + item.quantity, 0);
          const total = estimateTotal(lines, [], true);
          const minutes = table.opened_at ? Math.max(0, Math.floor((now - Date.parse(table.opened_at)) / 60000)) : null;
          return <article key={table.id} className={`card table-card table-status-${status}`}>
            <div className="table-card-head">
              <button className="table-card-link" onClick={() => onDispatch(table.id)}>
                <span className="table-code">{table.name}</span>
                <span className="table-details"><strong>{table.zone || 'Salón'}</strong>
                  {table.capacity && <span className="table-capacity"> • {table.capacity} pax</span>}
                  <span className="table-context">{status === 'free' ? 'Mesa disponible' : minutes === null ? 'Mesa activa' : `${minutes}m activo`}</span>
                </span>
              </button>
              <h2 className="sr-only">{table.name}</h2><span className="table-status">{tableStatuses[status]}</span>
            </div>
            <div className="table-card-foot">
              <span>{count ? <><strong className="money">{total !== null && formatMoney(total)}</strong> ({count} platos)</> : table.occupied ? 'Mesa activa' : 'Sin comandas'}</span>
              <div className="table-card-actions">
                <button className="secondary" aria-label={`Despacho de ${table.name}`} onClick={() => onDispatch(table.id)}><Icon name="list-check" /> Despacho</button>
                <button aria-label={`Cuenta de ${table.name}`} onClick={event => onAccount(table, event.currentTarget)}><Icon name="receipt" /> Ver cuenta</button>
              </div>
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

export default function WaiterService({ supabase, orderGateway, userId, admin = false, renderSettings }) {
  const [route, navigate] = useHashNavigation(admin ? 'admin' : 'waiter', 'tables', admin ? isAdminRoute : isWaiterRoute);
  const [tableSelection, setTableSelection] = useState(null);
  const [accountDialog, setAccountDialog] = useState(null);
  const [showDispatchTools, setShowDispatchTools] = useState(false);
  const selectedId = route.replace(/^service:/, '').match(tableRoute)?.[1];
  const view = route === 'service' ? 'tables' : ['tables', 'draft', 'kitchen', 'settings', 'menu', 'sales'].includes(route) ? route : 'dispatch';
  const filter = selectedId ?? (route === 'pickup' ? 'pickup' : 'all');
  const activeView = useRef(view);
  const { tables, connection: tableConnection, refresh } = useTables(supabase);
  const { orders, connection, busyOrder, actionMessage, transition, isActionBusy,
    refresh: refreshOrders } = useServiceOrders(orderGateway, 'waiter');
  const now = useOrderClock();
  const refreshTables = useCallback(() => refresh(true), [refresh]);
  const selected = tables?.find(table => table.id === selectedId);
  const activeOrders = ordersForDispatch(orders) ?? [];
  const visibleOrders = filterOrders(activeOrders, filter);
  const completedOrders = orders?.filter(order => order.status === 'Entregada' && order.type === 'table') ?? [];
  const unpaidPickups = selectedId ? [] : orders?.filter(order => order.type === 'pickup' && order.status === 'Entregada' && order.tracksPayment && !order.pickupPaidAt) ?? [];
  const visibleCompleted = filterOrders(completedOrders, filter);
  const readyCount = countReadyOrders(activeOrders);
  const visibleReadyCount = countReadyOrders(visibleOrders);
  const disabled = connection !== 'current' || busyOrder != null;

  useEffect(() => {
    activeView.current = view;
  }, [view]);
  useEffect(() => { setShowDispatchTools(false); }, [route]);

  function openDispatch(id) {
    navigate(`dispatch:${id}`);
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

  function pickupPayment(order) {
    if (!order.tracksPayment || order.type !== 'pickup') return null;
    if (order.pickupPaidAt) return <p className="pickup-paid">Pago registrado</p>;
    const total = estimateTotal(order.items, [], true);
    if (total === null) return <p className="help-text">El pedido tiene productos sin precio registrado.</p>;
    const busy = isActionBusy(order.id, 'pay_pickup');
    return <button className="secondary pickup-pay" disabled={disabled} aria-busy={busy} onClick={() => {
      if (window.confirm(`¿Registrar ${formatMoney(total)} para ${order.pickupReference}?`)) {
        applyTransition(order, 'pay_pickup', 'Pago del retiro registrado.');
      }
    }}>{busy ? 'Registrando…' : `Registrar pago · ${formatMoney(total)}`}</button>;
  }

  function dispatchActions(order) {
    const isPickup = order.type === 'pickup';
    if (order.status === 'Lista') {
      const busy = isActionBusy(order.id, 'deliver');
      return <button className="dispatch-action" disabled={disabled} aria-busy={busy}
        aria-label={`${isPickup ? 'Confirmar retiro' : 'Entregar comanda'} de ${orderDestination(order)}, #${order.id.slice(0, 8)}`}
        onClick={() => {
          if (isPickup && !window.confirm(`¿Confirmar el retiro de ${order.pickupReference}?`)) return;
          applyTransition(order, 'deliver', isPickup ? 'Retiro confirmado.' : 'Comanda entregada.');
        }}><Icon name="check" /> {busy ? 'Registrando…' : isPickup ? 'Confirmar retiro' : 'Entregar a comensal'}</button>;
    }
    if (!['Pendiente', 'En preparación'].includes(order.status)) return null;
    return <div className="dispatch-actions">
      <p className="waiting-order"><Icon name="clock-rotate-left" /> Esperando finalización de cocina</p>
      {order.submittedBy === userId && !order.pickupPaidAt && <button className="secondary" disabled={disabled}
        aria-busy={isActionBusy(order.id, 'cancel')} onClick={() => {
          if (window.confirm(`¿Cancelar la comanda #${order.id.slice(0, 8)} de ${orderDestination(order)}?`)) {
            applyTransition(order, 'cancel', 'Comanda cancelada.');
          }
        }}>{isActionBusy(order.id, 'cancel') ? 'Cancelando…' : 'Cancelar comanda'}</button>}
    </div>;
  }

  return <>
    <nav className={admin ? 'waiter-nav admin-bottom-nav' : 'waiter-nav'} aria-label={admin ? 'Vista de administración' : 'Vista de mesero'}>
      <button className="waiter-nav-item" aria-pressed={view === 'tables'} onClick={() => navigate('tables')}><Icon name="table-cells" /><span>Mesas</span></button>
      {admin && <button className="waiter-nav-item" aria-pressed={view === 'kitchen'} onClick={() => navigate('kitchen')}><Icon name="fire" /><span>Cocina</span></button>}
      <button className="waiter-nav-item waiter-nav-new" aria-label="Nueva comanda" title="Nueva comanda" aria-pressed={view === 'draft'} onClick={() => navigate('draft')}>
        <span className="waiter-nav-plus"><Icon name="plus" /></span><span>Comanda</span>
      </button>
      <button className="waiter-nav-item" aria-pressed={view === 'dispatch'} aria-label="Despacho" title="Despacho" onClick={() => navigate('dispatch')}>
        <span className="nav-dispatch-icon"><Icon name="bell-concierge" />{readyCount > 0 && <span className="waiter-nav-count" aria-hidden="true">{readyCount}</span>}</span><span>Despacho</span>
      </button>
      {admin && <button className="waiter-nav-item" aria-pressed={['settings', 'menu', 'sales'].includes(view)} onClick={() => navigate('settings')}><Icon name="sliders" /><span>Ajustes</span></button>}
    </nav>
    <div className="draft-screen" hidden={view !== 'draft'}>
      <OrderDraft supabase={supabase} userId={userId} tableSelection={tableSelection} onConfirmed={draftConfirmed} />
    </div>
    {view === 'kitchen' && <Kitchen orderGateway={orderGateway} />}
    {admin && renderSettings(view, navigate)}
    {view === 'tables' && <>
      {tableConnection === 'stale' &&
        <p className="notice warning" role="status">Las mesas pueden estar desactualizadas. Se sincronizarán al recuperar la conexión.</p>}
      <Salon tables={tables} orders={orders} now={now} onDispatch={openDispatch} onAccount={openAccount} connection={tableConnection} />
    </>}
    {view === 'dispatch' && <section aria-labelledby="dispatch-heading">
      <div className="heading dispatch-heading">
        <div><h1 id="dispatch-heading" aria-label="Despacho"><Icon name="bell-concierge" /> Pase de Despacho</h1>
        <div className="dispatch-tools-heading">{orders && <span className="count-pill" aria-live="polite">{visibleOrders.length} {visibleOrders.length === 1 ? 'comanda' : 'comandas'}</span>}
          <button className="secondary dispatch-tools-button" type="button" aria-label="Opciones de despacho" title="Opciones de despacho" onClick={() => setShowDispatchTools(value => !value)} aria-expanded={showDispatchTools}><Icon name="filter" /></button>
        </div></div>
        <p>Entregas en salón y pedidos para llevar</p>
      </div>
      {selected && <div className="dispatch-banner"><span>● &nbsp; Mostrando comandas de <strong>{selected.name}</strong></span>
        <button className="secondary" onClick={() => navigate('dispatch')}>Ver todo</button></div>}
      <div className="dispatch-filter" hidden={!showDispatchTools}>
        <label>Destino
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
        </label>
        {selected && <div className="table-card-actions">
          <button className="secondary" disabled={tableConnection !== 'current'} onClick={() => openDraft(selected)}>
            Nuevo pedido para esta mesa
          </button>
          <button aria-label={`Cuenta de ${selected.name}`} onClick={event => openAccount(selected, event.currentTarget)}>Cuenta</button>
        </div>}
      </div>
      <span className="sr-only" aria-live="polite">{visibleReadyCount} listas</span>
      <div className="dispatch-body">
      {connection === 'stale' &&
        <p className="notice warning" role="status">El despacho está desactualizado. Espera a que se recupere la conexión.</p>}
      {actionMessage && <p className={actionMessage.warning ? 'notice warning' : 'notice success'}
        role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
      {!orders && connection === 'loading' && <LoadingStatus>Cargando comandas…</LoadingStatus>}
      {visibleOrders.length === 0 && connection === 'current' && <p className="card empty">No hay comandas activas.</p>}
      <div className="queue dispatch-queue">
        {visibleOrders.map(order => <OrderCard order={order} now={now} key={order.id}>{dispatchActions(order)}{pickupPayment(order)}</OrderCard>)}
      </div>
      {unpaidPickups.length > 0 && <section className="ready-orders" aria-labelledby="unpaid-pickups">
        <h2 id="unpaid-pickups">Por cobrar ({unpaidPickups.length})</h2>
        <div className="queue">{unpaidPickups.map(order => <OrderCard order={order} now={now} key={order.id}>{pickupPayment(order)}</OrderCard>)}</div>
      </section>}
      {visibleCompleted.length > 0 && <details className="ready-orders dispatch-history">
        <summary>Entregas ({visibleCompleted.length})</summary>
        <div className="queue dispatch-queue">{visibleCompleted.map(order =>
          <OrderCard order={order} key={order.id} now={now}>
            {canCorrectDelivery(order, tables?.find(table => table.id === order.tableId)) &&
              <button className="secondary" disabled={disabled}
                aria-busy={isActionBusy(order.id, 'undo_delivery')}
                onClick={() => applyTransition(order, 'undo_delivery', 'Entrega corregida. La comanda volvió a despacho.')}>
                {isActionBusy(order.id, 'undo_delivery') ? 'Corrigiendo…' : 'Corregir entrega'}
              </button>}
          </OrderCard>)}</div>
      </details>}
      </div>
    </section>}
    {accountDialog && <TableAccount key={accountDialog.table.id} supabase={supabase} table={accountDialog.table}
      opener={accountDialog.opener} onChanged={refreshTables} onClose={() => setAccountDialog(null)} />}
  </>;
}
