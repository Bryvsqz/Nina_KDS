import React from 'react';
import useServiceOrders from './useServiceOrders.js';

function destination(order) {
  return order.order_type === 'pickup' ? `Para llevar · ${order.pickup_reference}` : order.table_name;
}

export default function Kitchen({ supabase, canStart }) {
  const { orders, connection, busyOrder, actionMessage, runAction } = useServiceOrders(supabase, 'kitchen');
  const queue = orders?.filter(order => order.status !== 'Cancelada');
  const cancelled = orders?.filter(order => order.status === 'Cancelada');
  const disabled = connection !== 'current' || busyOrder !== null;

  return <>
    <div className="heading">
      <span className="eyebrow">{canStart ? 'COCINA' : 'ADMINISTRACIÓN'}</span>
      <h1>Cola de cocina</h1>
      <p>Comandas pendientes y en preparación, ordenadas por llegada.</p>
    </div>
    {connection === 'stale' && <div className="notice warning" role="status">
      No se pudo actualizar la cola. Los datos pueden estar desactualizados. La cola se sincronizará al recuperar la conexión.
    </div>}
    {actionMessage && <div className="notice warning" role="status">{actionMessage.message}</div>}
    <div role="status">
      {cancelled?.map(order => <p className="notice warning" key={order.id}>
        Comanda cancelada · {destination(order)} · #{order.id.slice(0, 8)}
      </p>)}
    </div>
    {!orders && connection === 'loading' && <p role="status">Cargando comandas…</p>}
    <div className="queue">
      {queue?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas activas.</section>}
      {queue?.map(order => <article className="card order" key={order.id}>
        <div className="order-head">
          <h2>{destination(order)}</h2>
          <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
        </div>
        <p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
        <ul>{order.order_items.map(item => <li key={item.id}>
          <b>{item.quantity} ×</b> {item.dish_name}
          {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
          {order.status === 'En preparación' && <>
            <span className="portion-count" aria-live="polite">
              {item.ready_quantity} {item.ready_quantity === 1 ? 'lista' : 'listas'} · {item.quantity - item.ready_quantity} por preparar
            </span>
            {item.ready_quantity < item.quantity && <button className="portion-button" disabled={disabled}
              onClick={() => runAction(order.id, 'mark_portion_ready', {
                p_item_id: item.id, p_expected_ready: item.ready_quantity,
              })}
            >Marcar 1 lista</button>}
          </>}
        </li>)}</ul>
        {canStart && order.status === 'Pendiente' && <button disabled={disabled}
          onClick={() => runAction(order.id, 'start_preparation', { p_order_id: order.id })}
        >{busyOrder === order.id ? 'Guardando…' : 'Iniciar preparación'}</button>}
      </article>)}
    </div>
  </>;
}
