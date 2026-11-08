import React, { useEffect, useRef, useState } from 'react';

export default function Kitchen({ supabase, canStart }) {
  const [orders, setOrders] = useState(null);
  const [connection, setConnection] = useState('loading');
  const [busyOrder, setBusyOrder] = useState(null);
  const [actionMessage, setActionMessage] = useState('');
  const refreshQueue = useRef(null);

  useEffect(() => {
    let active = true;
    let refreshing = false;
    let refreshAgain = false;
    let connectionVersion = 0;

    function markOffline() {
      connectionVersion += 1;
      setConnection('stale');
    }

    async function refresh() {
      if (!navigator.onLine) {
        markOffline();
        return;
      }
      if (refreshing) {
        refreshAgain = true;
        return;
      }
      refreshing = true;
      const version = connectionVersion;
      const { data, error } = await supabase.from('orders')
        .select('id,created_at,status,table_name,order_items(id,dish_name,quantity,note)')
        .in('status', ['Pendiente', 'En preparación'])
        .order('created_at').order('id')
        .abortSignal(AbortSignal.timeout(8000));
      refreshing = false;
      if (!active) return;
      if (version === connectionVersion) {
        setConnection(error ? 'stale' : 'current');
        if (!error) setOrders(data);
      }
      if (refreshAgain) {
        refreshAgain = false;
        refresh();
      }
    }

    refreshQueue.current = () => {
      connectionVersion += 1;
      refresh();
    };
    refresh();
    const channel = supabase.channel('kitchen-orders')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, refresh)
      .subscribe(status => { if (status === 'SUBSCRIBED') refresh(); });
    const timer = setInterval(refresh, 3000);
    window.addEventListener('offline', markOffline);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      refreshQueue.current = null;
      clearInterval(timer);
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
      supabase.removeChannel(channel);
    };
  }, [supabase]);

  async function startPreparation(orderId) {
    setBusyOrder(orderId);
    setActionMessage('');
    const { error } = await supabase.rpc('start_preparation', { p_order_id: orderId })
      .abortSignal(AbortSignal.timeout(8000));
    if (error) {
      setActionMessage(error.code === 'KD001' ? error.message : 'No se confirmó el cambio. Revisa el estado actualizado de la comanda.');
    } else {
      setOrders(current => current.map(order => order.id === orderId && order.status === 'Pendiente'
        ? { ...order, status: 'En preparación' }
        : order));
    }
    setBusyOrder(null);
    refreshQueue.current?.();
  }

  return <>
    <div className="heading">
      <span className="eyebrow">OPERACIÓN</span>
      <h1>Cola de cocina</h1>
      <p>Comandas pendientes y en preparación, ordenadas por llegada.</p>
    </div>
    {connection === 'stale' && <div className="notice warning" role="status">
      No se pudo actualizar la cola. Los datos pueden estar desactualizados. La cola se sincronizará al recuperar la conexión.
    </div>}
    {actionMessage && <div className="notice warning" role="status">{actionMessage}</div>}
    {!orders && connection === 'loading' && <p role="status">Cargando comandas…</p>}
    <div className="queue">
      {orders?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas activas.</section>}
      {orders?.map(order => <article className="card order" key={order.id}>
        <div className="order-head">
          <h2>{order.table_name}</h2>
          <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
        </div>
        <p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
        <ul>{order.order_items.map(item => <li key={item.id}>
          <b>{item.quantity} ×</b> {item.dish_name}
          {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
        </li>)}</ul>
        {canStart && order.status === 'Pendiente' && <button
          disabled={connection !== 'current' || busyOrder !== null}
          onClick={() => startPreparation(order.id)}
        >{busyOrder === order.id ? 'Guardando…' : 'Iniciar preparación'}</button>}
      </article>)}
    </div>
  </>;
}
