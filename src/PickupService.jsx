import React from 'react';
import useServiceOrders from './useServiceOrders.js';
import LoadingStatus from './LoadingStatus.jsx';

export default function PickupService({ supabase }) {
  const { orders, connection, busyOrder, actionMessage, runAction, isActionBusy } = useServiceOrders(supabase, 'pickup');

  function confirmPickup(order) {
    if (!window.confirm(`¿Confirmar el retiro del pedido de ${order.pickup_reference}?`)) return;
    runAction(order.id, 'complete_pickup', { p_order_id: order.id }, {
      successMessage: 'Retiro confirmado.',
      updateOrders: current => current.filter(entry => entry.id !== order.id),
    });
  }

  return <>
    <div className="heading">
      <span className="eyebrow">PARA LLEVAR</span>
      <h1>Retiros</h1>
      <p>Verifica la referencia de recogida y confirma el retiro del pedido completo cuando esté listo.</p>
    </div>
    {connection === 'loading' && <LoadingStatus>Cargando pedidos…</LoadingStatus>}
    {connection === 'stale' && <p className="notice warning" role="status">
      No se pudieron actualizar los pedidos. Espera a que se recupere la conexión.
    </p>}
    {actionMessage && <p className={actionMessage.warning ? 'notice warning' : 'notice success'} role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
    {orders?.length === 0 && connection === 'current' && <p className="card empty">No hay pedidos pendientes de retiro.</p>}
    <div className="queue">
      {orders?.map(order => <article className="card order" key={order.id}>
        <div className="order-head">
          <h2>{order.pickup_reference}</h2>
          <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
        </div>
        <p className="muted order-meta">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
        <ul>{order.order_items.map(item => <li key={item.id}>
          <b>{item.quantity} ×</b> {item.dish_name}
          {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
          {order.status !== 'Lista' && <span className="portion-count">{item.quantity - item.ready_quantity} por preparar</span>}
        </li>)}</ul>
        {order.status === 'Lista' && <button disabled={connection !== 'current' || busyOrder !== null}
          aria-busy={isActionBusy(order.id, 'complete_pickup')}
          onClick={() => confirmPickup(order)}>{isActionBusy(order.id, 'complete_pickup') ? 'Confirmando…' : 'Confirmar retiro'}</button>}
      </article>)}
    </div>
  </>;
}
