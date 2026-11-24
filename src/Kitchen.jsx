import React, { useEffect, useRef, useState } from 'react';
import useServiceOrders from './useServiceOrders.js';
import LoadingStatus from './LoadingStatus.jsx';
import dingUrl from './assets/kitchen-ding.mp3';
import OrderCard, { orderDestination, useOrderClock } from './OrderCard.jsx';
import { ordersForKitchen } from './orderViews.js';

const actions = {
  start: { label: 'Iniciar preparación', busy: 'Iniciando…', message: 'Preparación iniciada.' },
  ready: { label: 'Marcar comanda lista', busy: 'Marcando…', message: 'Comanda lista para despacho.' },
  reopen: { label: 'Volver a preparación', busy: 'Corrigiendo…', message: 'La comanda volvió a preparación.' },
};

export default function Kitchen({ orderGateway, canStart }) {
  const { orders, connection, busyOrder, actionMessage, transition, isActionBusy } = useServiceOrders(orderGateway, 'kitchen');
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try { return localStorage.getItem('kds:kitchen-sound') === 'on'; } catch { return false; }
  });
  const seenOrders = useRef(null);
  const audio = useRef(null);
  const bell = useRef(null);
  const bellLoading = useRef(null);
  const bellOutput = useRef(null);
  const { queue, ready, cancelled } = ordersForKitchen(orders);
  const now = useOrderClock();
  const disabled = connection !== 'current' || busyOrder !== null;

  function audioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audio.current) audio.current = new AudioContextClass();
    return audio.current;
  }

  function loadBell(context) {
    if (bell.current) return Promise.resolve(bell.current);
    if (!bellLoading.current) {
      bellLoading.current = fetch(dingUrl)
        .then(response => {
          if (!response.ok) throw new Error('No se pudo cargar el timbre');
          return response.arrayBuffer();
        })
        .then(bytes => context.decodeAudioData(bytes))
        .then(buffer => {
          let peak = 0;
          for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
            for (const sample of buffer.getChannelData(channel)) peak = Math.max(peak, Math.abs(sample));
          }
          bell.current = { buffer, gain: Math.min(4, 1.25 / Math.max(peak, 0.01)) };
          return bell.current;
        })
        .catch(error => { bellLoading.current = null; throw error; });
    }
    return bellLoading.current;
  }

  function playNotice() {
    const context = audioContext();
    if (!context) return;
    Promise.all([context.resume(), loadBell(context)]).then(([, clip]) => {
      if (context.state !== 'running') return;
      if (!bellOutput.current) {
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 0;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.001;
        limiter.release.value = 0.18;
        limiter.connect(context.destination);
        bellOutput.current = limiter;
      }
      const source = context.createBufferSource();
      const volume = context.createGain();
      source.buffer = clip.buffer;
      volume.gain.value = clip.gain;
      source.connect(volume).connect(bellOutput.current);
      source.onended = () => { source.disconnect(); volume.disconnect(); };
      source.start();
    }).catch(() => {});
  }

  useEffect(() => {
    if (!canStart || !orders) return;
    const ids = new Set(orders.filter(order => order.status === 'Pendiente').map(order => order.id));
    if (seenOrders.current && soundEnabled && [...ids].some(id => !seenOrders.current.has(id))) playNotice();
    seenOrders.current = ids;
  }, [orders, soundEnabled, canStart]);

  useEffect(() => {
    if (!canStart || !soundEnabled) return;
    const context = audioContext();
    if (context) loadBell(context).catch(() => {});
    const unlock = () => audioContext()?.resume().catch(() => {});
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [canStart, soundEnabled]);

  useEffect(() => () => { audio.current?.close(); bellOutput.current = null; }, []);

  function toggleSound() {
    const next = !soundEnabled;
    if (next) audioContext()?.resume().catch(() => {});
    setSoundEnabled(next);
    try { localStorage.setItem('kds:kitchen-sound', next ? 'on' : 'off'); } catch {}
  }

  function renderOrder(order) {
    const action = order.status === 'Lista' ? 'reopen'
      : order.status === 'En preparación' ? 'ready'
        : canStart ? 'start' : null;
    const control = actions[action];
    const busy = isActionBusy(order.id, action);

    return <OrderCard key={order.id} order={order} now={now}>
      {control && <button className={action === 'reopen' ? 'secondary' : action === 'ready' ? 'confirm-button' : undefined}
        disabled={disabled} aria-busy={busy}
        onClick={() => transition(order, action, { successMessage: control.message })}>
        {busy ? control.busy : control.label}
      </button>}
    </OrderCard>;
  }

  return <>
    <div className="heading heading-with-actions">
      <h1>Cola de cocina</h1>
      {canStart && <div className="sound-controls">
        <button className="secondary" aria-pressed={soundEnabled} onClick={toggleSound}>
          Timbre {soundEnabled ? 'activado' : 'silenciado'}
        </button>
        {soundEnabled && <button className="secondary" onClick={playNotice}>Probar timbre</button>}
      </div>}
    </div>
    {connection === 'stale' && <p className="notice warning" role="status">
      La cola puede estar desactualizada. Las acciones se habilitarán al recuperar la conexión.
    </p>}
    {actionMessage && <p className={actionMessage.warning ? 'notice warning action-message' : 'notice success action-message'}
      role={actionMessage.warning ? 'alert' : 'status'}>{actionMessage.message}</p>}
    {cancelled?.length > 0 && <div role="status">
      {cancelled.map(order => <p className="notice warning" key={order.id}>
        Comanda cancelada · {orderDestination(order)} · #{order.id.slice(0, 8)}
      </p>)}
    </div>}
    {!orders && connection === 'loading' && <LoadingStatus>Cargando comandas…</LoadingStatus>}
    {queue?.length === 0 && connection === 'current' && <p className="card empty">No hay comandas pendientes de preparación.</p>}
    {queue?.length > 0 && <div className="queue kitchen-queue">{queue.map(renderOrder)}</div>}
    {ready?.length > 0 && <section className="ready-orders" aria-labelledby="ready-orders-heading">
      <h2 id="ready-orders-heading">Listas para despacho <span className="count-pill">{ready.length}</span></h2>
      <div className="queue kitchen-queue">{ready.map(renderOrder)}</div>
    </section>}
  </>;
}
