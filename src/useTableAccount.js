import { useEffect, useRef, useState } from 'react';

export default function useTableAccount(supabase, tableId) {
  const [state, setState] = useState({ account: null, connection: 'loading' });
  const refreshRef = useRef(null);

  useEffect(() => {
    let active = true;
    let generation = 0;
    let pending = false;
    let again = false;
    setState({ account: null, connection: 'loading' });
    function offline() {
      generation += 1;
      setState(current => ({ ...current, connection: 'stale' }));
    }
    async function refresh(force = false) {
      if (!navigator.onLine) { offline(); return; }
      if (pending) { again = true; return; }
      pending = true;
      const version = generation;
      if (force) setState(current => ({ ...current, connection: 'refreshing' }));
      try {
        const { data, error } = await supabase.rpc('get_table_account', { p_table_id: tableId })
          .abortSignal(AbortSignal.timeout(8000));
        if (active && version === generation) setState(current => error || !data
          ? { ...current, connection: 'stale' } : { account: data, connection: 'current' });
      } catch {
        if (active && version === generation) setState(current => ({ ...current, connection: 'stale' }));
      } finally {
        pending = false;
        if (active && again) { again = false; refresh(); }
      }
    }
    const update = () => refresh();
    refreshRef.current = () => {
      generation += 1;
      setState(current => ({ ...current, connection: 'refreshing' }));
      return refresh(true);
    };
    refresh();
    const channel = supabase.channel(`kds-account:${tableId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `table_id=eq.${tableId}` }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_bills' }, update)
      .subscribe(status => { if (status === 'SUBSCRIBED') refresh(); });
    const timer = setInterval(update, 3000);
    window.addEventListener('online', update);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', update);
    return () => {
      active = false;
      refreshRef.current = null;
      clearInterval(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', update);
      supabase.removeChannel(channel);
    };
  }, [supabase, tableId]);

  return { ...state, refresh: () => refreshRef.current?.() };
}
