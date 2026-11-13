import React, { useEffect, useRef, useState } from 'react';
import useServiceOrders from './useServiceOrders.js';

function destination(order) {
  return order.order_type === 'pickup' ? `Para llevar · ${order.pickup_reference}` : order.table_name;
}

export default function Kitchen({ supabase, canStart }) {
  const { orders, connection, busyOrder, actionMessage, runAction } = useServiceOrders(supabase, 'kitchen');
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try { return localStorage.getItem('kds:kitchen-sound') === 'on'; } catch { return false; }
  });
  const seenOrders = useRef(null);
  const audio = useRef(null);
  const queue = orders?.filter(order => order.status === 'Pendiente' || order.status === 'En preparación');
  const readyQueue = orders?.filter(order => order.status === 'Lista');
  const cancelled = orders?.filter(order => order.status === 'Cancelada');
  const disabled = connection !== 'current' || busyOrder !== null;

  function audioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audio.current) audio.current = new AudioContextClass();
    return audio.current;
  }

  function playNotice() {
    const context = audioContext();
    if (!context) return;
    context.resume().then(() => {
      const oscillator = context.createOscillator();
      const volume = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 740;
      volume.gain.setValueAtTime(0.08, context.currentTime);
      volume.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.25);
      oscillator.connect(volume).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.25);
    }).catch(() => {});
  }

  useEffect(() => {
    if (!canStart || !orders) return;
    const ids = new Set(orders.filter(order => order.status === 'Pendiente' || order.status === 'En preparación').map(order => order.id));
    if (seenOrders.current && soundEnabled && [...ids].some(id => !seenOrders.current.has(id))) playNotice();
    seenOrders.current = ids;
  }, [orders, soundEnabled, canStart]);

  useEffect(() => {
    if (!canStart || !soundEnabled) return;
    const unlock = () => audioContext()?.resume().catch(() => {});
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [canStart, soundEnabled]);

  useEffect(() => () => { audio.current?.close(); }, []);

  function toggleSound() {
    const next = !soundEnabled;
    if (next) audioContext()?.resume().catch(() => {});
    setSoundEnabled(next);
    try { localStorage.setItem('kds:kitchen-sound', next ? 'on' : 'off'); } catch {}
  }

  function undoReady(order, item, expectedReady = item.ready_quantity) {
    runAction(order.id, 'undo_portion_ready', {
      p_item_id: item.id, p_expected_ready: expectedReady,
    }, { successMessage: 'Corrección registrada. La porción volvió a preparación.' });
  }

  function renderOrder(order) {
    return <article className="card order" key={order.id}>
      <div className="order-head">
        <h2>{destination(order)}</h2>
        <span className={order.status === 'Pendiente' ? 'badge' : 'badge preparing'}>{order.status}</span>
      </div>
      <p className="muted">{new Date(order.created_at).toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })} · #{order.id.slice(0, 8)}</p>
      <ul>{order.order_items.map(item => <li key={item.id}>
        <b>{item.quantity} ×</b> {item.dish_name}
        {item.note && <span className="item-note"><strong>Indicaciones</strong> {item.note}</span>}
        {order.status !== 'Pendiente' && <>
          <span className="portion-count" aria-live="polite">
            {item.ready_quantity} {item.ready_quantity === 1 ? 'lista' : 'listas'} · {item.quantity - item.ready_quantity} por preparar
          </span>
          {order.status === 'En preparación' && item.ready_quantity < item.quantity && <button className="portion-button" disabled={disabled}
            aria-label={`Marcar una porción lista de ${item.dish_name}, ${destination(order)}`}
            onClick={() => runAction(order.id, 'mark_portion_ready', {
              p_item_id: item.id, p_expected_ready: item.ready_quantity,
            }, {
              successMessage: 'Porción marcada como lista.',
              undoAction: () => undoReady(order, item, item.ready_quantity + 1),
            })}
          >Marcar 1 lista</button>}
          {item.ready_quantity > item.delivered_quantity && <button className="secondary portion-button" disabled={disabled}
            aria-label={`Corregir una porción lista de ${item.dish_name}, ${destination(order)}`}
            onClick={() => undoReady(order, item)}
          >Corregir 1 lista</button>}
        </>}
      </li>)}</ul>
      {canStart && order.status === 'Pendiente' && <button disabled={disabled}
        onClick={() => runAction(order.id, 'start_preparation', { p_order_id: order.id })}
      >{busyOrder === order.id ? 'Guardando…' : 'Iniciar preparación'}</button>}
    </article>;
  }

  return <>
    <div className="heading">
      <span className="eyebrow">{canStart ? 'COCINA' : 'ADMINISTRACIÓN'}</span>
      <h1>Cola de cocina</h1>
      <p>Comandas pendientes y en preparación, ordenadas por llegada.</p>
      {canStart && <button className="secondary" aria-pressed={soundEnabled} onClick={toggleSound}>
        Aviso sonoro: {soundEnabled ? 'activado' : 'silenciado'}
      </button>}
    </div>
    {connection === 'stale' && <div className="notice warning" role="status">
      No se pudo actualizar la cola. Los datos pueden estar desactualizados. La cola se sincronizará al recuperar la conexión.
    </div>}
    {actionMessage && <div className={actionMessage.warning ? 'notice warning action-message' : 'notice action-message'} role="status">
      {actionMessage.message}
      {actionMessage.undoAction && <button className="secondary" disabled={disabled} onClick={actionMessage.undoAction}>Deshacer</button>}
    </div>}
    <div role="status">
      {cancelled?.map(order => <p className="notice warning" key={order.id}>
        Comanda cancelada · {destination(order)} · #{order.id.slice(0, 8)}
      </p>)}
    </div>
    {!orders && connection === 'loading' && <p role="status">Cargando comandas…</p>}
    <div className="queue">
      {queue?.length === 0 && connection === 'current' && <section className="card empty">No hay comandas pendientes de preparación.</section>}
      {queue?.map(renderOrder)}
    </div>
    {readyQueue?.length > 0 && <section className="ready-orders" aria-labelledby="ready-orders-heading">
      <h2 id="ready-orders-heading">Listas para entrega o retiro ({readyQueue.length})</h2>
      <p>Consulta estas comandas y corrige una porción marcada por error antes de su entrega.</p>
      <div className="queue">{readyQueue.map(renderOrder)}</div>
    </section>}
  </>;
}
