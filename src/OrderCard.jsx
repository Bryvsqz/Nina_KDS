import React, { useEffect, useState } from 'react';

const clock = new Intl.DateTimeFormat('es-PE', { hour: '2-digit', minute: '2-digit' });
const badgeClasses = {
  Pendiente: 'pending', 'En preparación': 'preparing', Lista: 'ready',
  Entregada: 'delivered', Cancelada: 'cancelled',
};

export function orderDestination(order) {
  return order.type === 'pickup' ? order.pickupReference : order.tableName;
}

export function useOrderClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export default function OrderCard({ order, now = Date.now(), children }) {
  const created = new Date(order.createdAt);
  const finished = order.completedAt ?? order.cancelledAt;
  const duration = Math.max(0, Math.floor(((finished ? Date.parse(finished) : now) - created.getTime()) / 60000));
  const pickup = order.type === 'pickup';

  return <article className="card order" aria-label={`Comanda ${order.id.slice(0, 8)} · ${orderDestination(order)}`}>
    <div className="order-head">
      <div>
        <p className="order-meta"><span>{pickup ? 'Para llevar' : 'Salón'}</span><span>#{order.id.slice(0, 8)}</span></p>
        <h3>{orderDestination(order)}</h3>
      </div>
      <span className={`badge ${badgeClasses[order.status] ?? ''}`}>{order.status}</span>
    </div>
    <p className="order-time"><time dateTime={order.createdAt}>{clock.format(created)}</time> · {duration} min</p>
    <ul className="order-items">
      {order.items.map(item => <li key={item.id}>
        <span className="order-quantity">{item.quantity} ×</span>
        <div className="order-item-detail">
          <strong>{item.name}</strong>
          {item.note && <span className="item-note">{item.note}</span>}
        </div>
      </li>)}
    </ul>
    {children && <div className="order-actions">{children}</div>}
  </article>;
}
