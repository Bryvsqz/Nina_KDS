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

export default function OrderCard({ order, now = Date.now(), kitchen = false, children }) {
  const created = new Date(order.createdAt);
  const finished = order.completedAt ?? order.cancelledAt;
  const duration = Math.max(0, Math.floor(((finished ? Date.parse(finished) : now) - created.getTime()) / 60000));
  const pickup = order.type === 'pickup';

  const statusLabel = !kitchen && order.status === 'Lista' ? 'Listo para servir'
    : !kitchen && order.status === 'Pendiente' ? 'Pendiente cocina' : order.status;

  return <article className={`card order ${kitchen ? 'kitchen-ticket' : 'dispatch-ticket'} order-${badgeClasses[order.status]}`} aria-label={`Comanda ${order.id.slice(0, 8)} · ${orderDestination(order)}`}>
    <div className="order-head">
      <div className="ticket-identity">
        <span className="ticket-destination">{pickup ? 'Llevar' : order.tableName}</span>
        <div><h3 className="order-meta">#{order.id.slice(0, 8)}</h3>
          <p className="order-time">{pickup && <>{order.pickupReference} • </>}<time dateTime={order.createdAt} title={clock.format(created)}>{duration}m{kitchen && !finished ? ' en espera' : ''}</time></p>
        </div>
      </div>
      <span className={`badge ${badgeClasses[order.status] ?? ''}`}>{statusLabel}</span>
    </div>
    <ul className="order-items">
      {order.items.map(item => <li key={item.id}>
          <span className="order-item-detail"><strong className="order-quantity">{item.quantity}x</strong> {item.name}</span>
          {item.note && <span className="item-note">{item.note}</span>}
      </li>)}
    </ul>
    {children && <div className="order-actions">{children}</div>}
  </article>;
}
