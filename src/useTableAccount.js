import { useCallback, useEffect, useRef, useState } from 'react';

export default function useTableAccount(supabase, tableId) {
  const [state, setState] = useState({ account: null, connection: 'loading' });
  const refreshRef = useRef(null);

  useEffect(() => {
    let active = true;
    let request = null;
    let again = false;
    setState({ account: null, connection: 'loading' });
    function offline() {
      request = null;
      again = false;
      setState(current => ({ ...current, connection: 'stale' }));
    }
    async function refresh(force = false) {
      if (!navigator.onLine) { offline(); return null; }
      if (request && !force) {
        again = true;
        return null;
      }
      const signal = AbortSignal.timeout(8000);
      request = signal;
      if (force) setState(current => ({ ...current, connection: 'refreshing' }));
      try {
        const { data, error } = await supabase.rpc('get_table_account', { p_table_id: tableId })
          .abortSignal(signal);
        if (!active || request !== signal) return null;
        if (error || !data) {
          setState(current => ({ ...current, connection: 'stale' }));
          return null;
        }
        setState({ account: data, connection: 'current' });
        return data;
      } catch {
        if (active && request === signal) setState(current => ({ ...current, connection: 'stale' }));
        return null;
      } finally {
        if (request === signal) {
          request = null;
          if (active && again) {
            again = false;
            refresh();
          }
        }
      }
    }
    const update = () => refresh();
    refreshRef.current = () => refresh(true);
    refresh();
    const channel = supabase.channel(`kds-account:${tableId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders', filter: `table_id=eq.${tableId}` }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_bills' }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_visits', filter: `table_id=eq.${tableId}` }, update)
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

  const refresh = useCallback(() => refreshRef.current?.(), []);
  return { ...state, refresh };
}
