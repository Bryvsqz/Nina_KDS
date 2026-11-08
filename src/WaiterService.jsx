import React, { useState } from 'react';
import OrderDraft from './Waiter.jsx';
import useServiceOrders from './useServiceOrders.js';

export default function WaiterService({ supabase, userId }) {
  const [showService, setShowService] = useState(false);
  const { orders, connection, busyOrder, actionMessage, runAction } = useServiceOrders(supabase, 'waiter');
  const disabled = connection !== 'current' || busyOrder !== null;
  const readyCount = orders?.reduce((total, order) => total + order.order_items.reduce(
    (count, item) => count + item.ready_quantity - item.delivered_quantity, 0,
  ), 0) ?? 0;

  function cancel(order) {
    const confirmed = window.confirm(`¿Cancelar la comanda #${order.id.slice(0, 8)} de ${order.table_name}? Se conservarán las entregas registradas.`);
    if (confirmed) runAction(order.id, 'cancel_order', { p_order_id: order.id }, 'Comanda cancelada. Se conservaron las entregas registradas.');
  }

  return <>
    <nav className="service-nav" aria-label="Vista de mesero">
      <button className={showService ? 'secondary' : undefined} aria-pressed={!showService}
        onClick={() => setShowService(false)}>Nueva comanda</button>
      <button className={showService ? undefined : 'secondary'} aria-pressed={showService}
        onClick={() => setShowService(true)}>Servicio <span aria-live="polite">· {readyCount} por recoger</span></button>
    </nav>
    <div hidden={showService}>
      <OrderDraft supabase={supabase} userId={userId} />
    </div>
    <section hidden={!showService} aria-labelledby="service-heading">
      <div className="heading">
        <span className="eyebrow">MESERO</span>
        <h1 id="service-heading">Servicio de mesa</h1>
        <p>Confirma cada porción después de llevarla a la mesa.</p>
      </div>
      {connection === 'stale' && <div className="notice warning" role="status">
        No se pudo actualizar el servicio. Los datos pueden estar desactualizados. Espera a que se recupere la conexión.
      </div>}
      {actionMessage && <div className={actionMessage.warning ? 'notice warning' : 'notice'} role="status">{actionMessage.message}</div>}
      {!orders && connection === 'loading' && <p role="status">Cargando comandas…</p>}
      <div className="queue">
        {orders?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas activas.</section>}
        {orders?.map(order => <article className="card order" key={order.id}>
          <div className="order-head">
            <h2>{order.table_name}</h2>
            <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
          </div>
          <p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
          <ul>{order.order_items.map(item => {
            const ready = item.ready_quantity - item.delivered_quantity;
            return <li key={item.id}>
              <b>{item.quantity} ×</b> {item.dish_name}
              {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
              <span className="portion-count">
                <strong>{ready} por recoger</strong> · {item.delivered_quantity} {item.delivered_quantity === 1 ? 'entregada' : 'entregadas'} · {item.quantity - item.ready_quantity} por preparar
              </span>
              {ready > 0 && <button className="portion-button" disabled={disabled}
                onClick={() => runAction(order.id, 'deliver_portion', {
                  p_item_id: item.id, p_expected_delivered: item.delivered_quantity,
                })}
              >Entregar 1 porción</button>}
            </li>;
          })}</ul>
          {order.status !== 'Lista' && <button className="secondary" disabled={disabled}
            onClick={() => cancel(order)}>Cancelar comanda</button>}
        </article>)}
      </div>
    </section>
  </>;
}
