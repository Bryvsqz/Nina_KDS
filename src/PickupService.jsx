import React from 'react';
import useServiceOrders from './useServiceOrders.js';
import LoadingStatus from './LoadingStatus.jsx';
import OrderCard, { useOrderClock } from './OrderCard.jsx';
import { countReadyOrders } from './orderViews.js';

export default function PickupService({ orderGateway, userId }) {
  const { orders, connection, busyOrder, actionMessage, transition, isActionBusy } = useServiceOrders(orderGateway, 'pickup');
  const disabled = connection !== 'current' || busyOrder !== null;
  const now = useOrderClock();

  function confirmPickup(order) {
    if (window.confirm(`¿Confirmar el retiro de ${order.pickupReference}?`)) {
      transition(order, 'deliver', { successMessage: 'Retiro confirmado.' });
    }
  }

  function cancelPickup(order) {
    if (window.confirm(`¿Cancelar la comanda para ${order.pickupReference}?`)) {
      transition(order, 'cancel', { successMessage: 'Comanda cancelada.' });
    }
  }

  return <>
    <div className="heading heading-with-actions">
      <h1>Retiros</h1>
      <span className="count-pill">{countReadyOrders(orders)} listas</span>
    </div>
    {connection === 'loading' && <LoadingStatus>Cargando pedidos…</LoadingStatus>}
    {connection === 'stale' && <p className="notice warning" role="status">
      Los pedidos pueden estar desactualizados. Las acciones se habilitarán al recuperar la conexión.
    </p>}
    {actionMessage && <p className={actionMessage.warning ? 'notice warning' : 'notice success'}
      role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
    {orders?.length === 0 && connection === 'current' && <p className="card empty">No hay pedidos pendientes de retiro.</p>}
    {orders?.length > 0 && <div className="queue">
      {orders.map(order => <OrderCard key={order.id} order={order} now={now}>
        {order.status === 'Lista' ? <button className="confirm-button" disabled={disabled}
          aria-busy={isActionBusy(order.id, 'deliver')} onClick={() => confirmPickup(order)}>Confirmar retiro</button>
          : order.submittedBy === userId && <button className="secondary" disabled={disabled}
            aria-busy={isActionBusy(order.id, 'cancel')} onClick={() => cancelPickup(order)}>Cancelar comanda</button>}
      </OrderCard>)}
    </div>}
  </>;
}
