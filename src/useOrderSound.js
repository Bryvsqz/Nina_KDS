import { useEffect, useRef, useState } from 'react';
import dingUrl from './assets/kitchen-ding.mp3';
import useServiceOrders from './useServiceOrders.js';

export default function useOrderSound(gateway, role) {
  const storageKey = `kds:${role}-sound`;
  const [preference, setPreference] = useState(null);
  const enabled = preference?.key === storageKey && preference.enabled;
  const canPlay = useRef(false);
  const audio = useRef(null);
  const clip = useRef(null);
  const previous = useRef(null);
  const queued = useRef(new Set());
  const preferenceVersion = useRef(0);
  const { orders } = useServiceOrders(gateway, 'sound', Boolean(role));

  useEffect(() => {
    let saved = false;
    try { saved = localStorage.getItem(storageKey) === 'on'; } catch {}
    canPlay.current = saved;
    setPreference({ key: storageKey, enabled: saved });
  }, [storageKey]);

  function unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    audio.current ??= new Context();
    const context = audio.current;
    context.resume().catch(() => {});
    clip.current ??= fetch(dingUrl).then(response => {
      if (!response.ok) throw new Error('No se pudo cargar el timbre');
      return response.arrayBuffer();
    }).then(data => context.decodeAudioData(data)).catch(() => {
      clip.current = null;
      return null;
    });
  }

  function toggle() {
    const next = !enabled;
    preferenceVersion.current += 1;
    canPlay.current = next;
    setPreference({ key: storageKey, enabled: next });
    try { localStorage.setItem(storageKey, next ? 'on' : 'off'); } catch {}
    if (next) unlock();
    else {
      for (const source of queued.current) source.stop();
      queued.current.clear();
      audio.current?.suspend().catch(() => {});
    }
  }

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [enabled]);

  useEffect(() => {
    if (!orders || !role) return;
    const last = previous.current;
    previous.current = new Map(orders.map(order => [order.id, `${order.status}:${order.version}`]));
    if (!last || !canPlay.current) return;
    const changed = orders.filter(order => last.get(order.id) !== previous.current.get(order.id) && (
      (role !== 'kitchen' && order.status === 'Lista') || (role !== 'waiter' && order.status === 'Pendiente')
    )).length;
    if (!changed) return;
    const context = audio.current;
    const version = preferenceVersion.current;
    clip.current?.then(buffer => {
      if (!buffer || !canPlay.current || version !== preferenceVersion.current || context?.state !== 'running') return;
      for (let index = 0; index < changed; index += 1) {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        queued.current.add(source);
        source.onended = () => { queued.current.delete(source); source.disconnect(); };
        source.start(context.currentTime + index * buffer.duration);
      }
    });
  }, [orders, role]);

  useEffect(() => () => {
    canPlay.current = false;
    audio.current?.close().catch(() => {});
  }, []);

  return { enabled: Boolean(enabled), toggle };
}
