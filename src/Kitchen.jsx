import React from 'react';
import useServiceOrders from './useServiceOrders.js';
import LoadingStatus from './LoadingStatus.jsx';
import OrderCard, { orderDestination, useOrderClock } from './OrderCard.jsx';
import { ordersForKitchen } from './orderViews.js';
import Icon from './Icon.jsx';
import { elapsedSeconds, formatElapsed } from './orderPresentation.js';

const actions = {
  start: { label: 'Iniciar preparación', busy: 'Iniciando…', message: 'Preparación iniciada.' },
  ready: { label: 'Marcar comanda lista', busy: 'Marcando…', message: 'Comanda lista para despacho.' },
  reopen: { label: 'Volver a preparación', busy: 'Corrigiendo…', message: 'La comanda volvió a preparación.' },
};

export default function Kitchen({ orderGateway }) {
  const { orders, connection, busyOrder, actionMessage, transition, isActionBusy } = useServiceOrders(orderGateway, 'kitchen');
  const { queue, ready, cancelled } = ordersForKitchen(orders);
  const now = useOrderClock();
  const disabled = connection !== 'current' || busyOrder !== null;

  function renderOrder(order) {
    const action = order.status === 'Lista' ? 'reopen'
      : order.status === 'En preparación' ? 'ready'
        : 'start';
    const control = actions[action];
    const busy = isActionBusy(order.id, action);

    return <OrderCard key={order.id} order={order} now={now} kitchen>
      {control && <button className={action === 'reopen' ? 'secondary' : action === 'ready' ? 'confirm-button' : 'prepare-button'}
        aria-label={control.label}
        disabled={disabled} aria-busy={busy}
        onClick={() => transition(order, action, { successMessage: control.message })}>
        <Icon name={action === 'start' ? 'fire' : action === 'ready' ? 'check' : 'rotate-left'} /> {busy ? control.busy : action === 'start' ? 'Preparar' : action === 'ready' ? 'Listo (Enviar a Pase)' : control.label}
      </button>}
    </OrderCard>;
  }

  return <>
    <div className="heading kitchen-heading"><h1 className="sr-only">Cola de cocina</h1>
      <div className="kitchen-summary">
        <div><span>En marcha</span><strong>{queue?.length ?? 0}</strong></div>
        <div><span>Espera promedio</span><strong>{queue?.length ? formatElapsed(Math.round(queue.reduce((sum, order) => sum + elapsedSeconds(order.createdAt, now), 0) / queue.length)) : '—'}</strong></div>
      </div>
    </div>
    <div className="kitchen-body">
    {connection === 'stale' && <p className="notice warning" role="status">
      La cola puede estar desactualizada. Las acciones se habilitarán al recuperar la conexión.
    </p>}
    {actionMessage && <p className={actionMessage.warning ? 'notice warning action-message' : 'notice success action-message'}
      role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
    {cancelled?.length > 0 && <div role="status">
      {cancelled.map(order => <p className="notice warning" key={order.id}>
        Comanda cancelada · {orderDestination(order)} · #{order.id.slice(0, 8)}
        {order.cancelledAt && <> · {formatElapsed(elapsedSeconds(order.createdAt, Date.parse(order.cancelledAt)))}</>}
      </p>)}
    </div>}
    {!orders && connection === 'loading' && <LoadingStatus>Cargando comandas…</LoadingStatus>}
    {queue?.length === 0 && connection === 'current' && <p className="card empty">No hay comandas pendientes de preparación.</p>}
    {queue?.length > 0 && <div className="queue kitchen-queue">{queue.map(renderOrder)}</div>}
    {ready?.length > 0 && <section className="ready-orders" aria-labelledby="ready-orders-heading">
      <h2 id="ready-orders-heading">Listas para despacho <span className="count-pill">{ready.length}</span></h2>
      <div className="queue kitchen-queue">{ready.map(renderOrder)}</div>
    </section>}
    </div>
  </>;
}
