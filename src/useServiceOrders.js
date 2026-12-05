import { useCallback, useEffect, useRef, useState } from 'react';

export default function useServiceOrders(gateway, view, enabled = true) {
  const [orders, setOrders] = useState(null);
  const [connection, setConnection] = useState('loading');
  const [busyAction, setBusyAction] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);
  const actionInFlight = useRef(false);
  const refreshQueue = useRef(null);
  const refresh = useCallback(() => refreshQueue.current?.(), []);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let generation = 0;
    let inFlight = null;

    function markOffline() {
      generation += 1;
      inFlight = null;
      setConnection('stale');
    }

    function refresh(force = false) {
      if (!navigator.onLine) {
        markOffline();
        return;
      }
      if (inFlight && !force) return inFlight;

      const request = ++generation;
      if (force) setConnection('refreshing');
      inFlight = gateway.list(view).then(updated => {
        if (!active || generation !== request) return;
        setOrders(updated);
        setConnection('current');
      }).catch(() => {
        if (active && generation === request) setConnection('stale');
      }).finally(() => {
        if (generation === request) inFlight = null;
      });
      return inFlight;
    }

    const update = () => refresh();
    refreshQueue.current = () => refresh(true);
    update();
    const unsubscribe = gateway.subscribe(view, update);
    const timer = setInterval(update, 3000);
    window.addEventListener('offline', markOffline);
    window.addEventListener('online', update);
    window.addEventListener('focus', update);
    return () => {
      active = false;
      refreshQueue.current = null;
      clearInterval(timer);
      window.removeEventListener('offline', markOffline);
      window.removeEventListener('online', update);
      window.removeEventListener('focus', update);
      unsubscribe();
    };
  }, [gateway, view, enabled]);

  async function transition(order, action, { successMessage } = {}) {
    if (actionInFlight.current || connection !== 'current' || !navigator.onLine) return false;
    actionInFlight.current = true;
    setBusyAction({ orderId: order.id, action });
    setActionMessage(null);
    let confirmed = false;

    try {
      await gateway.transition(order, action);
      confirmed = true;
    } catch (error) {
      const rejected = ['KD001', 'KD002', '42501'].includes(error.code);
      if (!rejected && action === 'pay_pickup') {
        confirmed = Boolean(await gateway.findPickupPayment(order.id).catch(() => null));
      }
      const message = rejected
        ? error.message
        : 'No se confirmó el cambio. Revisa el estado actualizado de la comanda antes de repetirlo.';
      if (!confirmed) setActionMessage({ message, warning: true });
    } finally {
      await refreshQueue.current?.();
      actionInFlight.current = false;
      setBusyAction(null);
    }
    if (confirmed && successMessage) setActionMessage({ message: successMessage, warning: false });
    return confirmed;
  }

  return {
    orders, connection, actionMessage, transition,
    refresh,
    busyOrder: busyAction?.orderId ?? null,
    isActionBusy: (orderId, action) => busyAction?.orderId === orderId && busyAction.action === action,
  };
}
