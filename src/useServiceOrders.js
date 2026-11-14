import { useEffect, useRef, useState } from 'react';

const activeStatuses = ['Pendiente', 'En preparación', 'Lista'];
const cancellationNoticeMs = 10 * 60 * 1000;

export default function useServiceOrders(supabase, view) {
  const [orders, setOrders] = useState(null);
  const [connection, setConnection] = useState('loading');
  const [busyOrder, setBusyOrder] = useState(null);
  const [busyAction, setBusyAction] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);
  const runningAction = useRef(false);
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
      const query = supabase.from('orders')
        .select('id,created_at,completed_at,status,table_id,table_name,submitted_by,order_type,pickup_reference,cancelled_at,bill_id,bill:table_bills(status),order_items(id,dish_name,quantity,note,ready_quantity,delivered_quantity)')
        .order('created_at').order('id');
      if (view === 'kitchen') {
        const since = new Date(Date.now() - cancellationNoticeMs).toISOString();
        query.or(`status.in.(${activeStatuses.join(',')}),and(status.eq.Cancelada,cancelled_at.gte.${since})`);
      } else if (view === 'pickup') {
        query.in('status', activeStatuses).eq('order_type', 'pickup');
      } else {
        const since = new Date(Date.now() - cancellationNoticeMs).toISOString();
        query.or(`status.in.(${activeStatuses.join(',')}),and(status.eq.Entregada,completed_at.gte.${since})`)
          .eq('order_type', 'table');
      }
      const { data, error } = await query.abortSignal(AbortSignal.timeout(8000));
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
      setConnection('refreshing');
      refresh();
    };
    refresh();
    const channel = supabase.channel(`kds-orders:${view}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_bills' }, refresh)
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
  }, [supabase, view]);

  async function runAction(orderId, name, args, { successMessage, updateOrders, undoAction } = {}) {
    if (runningAction.current || connection !== 'current' || !navigator.onLine) return false;
    runningAction.current = true;
    setBusyOrder(orderId);
    setBusyAction({ orderId, name, itemId: args.p_item_id ?? null });
    setActionMessage(null);
    const { error } = await supabase.rpc(name, args).abortSignal(AbortSignal.timeout(8000));
    if (error) {
      const message = error.code === 'KD001' || error.code === '42501'
        ? error.message
        : 'No se confirmó el cambio. Revisa las cantidades y el estado actualizado antes de repetirlo.';
      setActionMessage({ message, warning: true });
    } else {
      if (updateOrders) setOrders(updateOrders);
      if (successMessage) setActionMessage({ message: successMessage, warning: false, undoAction });
    }
    refreshQueue.current?.();
    runningAction.current = false;
    setBusyOrder(null);
    setBusyAction(null);
    return !error;
  }

  const isActionBusy = (orderId, name, itemId = null) => busyAction?.orderId === orderId
    && busyAction.name === name && busyAction.itemId === itemId;

  return { orders, connection, busyOrder, actionMessage, runAction, isActionBusy };
}
