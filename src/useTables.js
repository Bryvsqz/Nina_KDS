import { useCallback, useEffect, useId, useRef, useState } from 'react';

const byNumber = new Intl.Collator('es-PE', { numeric: true, sensitivity: 'base' });

export function sortTables(tables) {
  return [...tables].sort((a, b) => byNumber.compare(a.name, b.name));
}

export default function useTables(supabase) {
  const [tables, setTables] = useState(null);
  const [connection, setConnection] = useState('loading');
  const request = useRef(null);
  const channelId = useId();

  const refresh = useCallback(async (force = false) => {
    if (!navigator.onLine) {
      request.current = null;
      setConnection('stale');
      return;
    }
    if (request.current && !force) return;
    const signal = AbortSignal.timeout(8000);
    request.current = signal;
    try {
      const { data, error } = await supabase.rpc('get_service_tables').abortSignal(signal);
      if (request.current !== signal) return;
      setConnection(error || !data ? 'stale' : 'current');
      if (!error && data) setTables(sortTables(data));
    } catch {
      if (request.current === signal) setConnection('stale');
    } finally {
      if (request.current === signal) request.current = null;
    }
  }, [supabase]);

  useEffect(() => {
    const update = () => refresh();
    refresh();
    const channel = supabase.channel(`kds-tables:${channelId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_tables' }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'table_visits' }, update)
      .subscribe(status => { if (status === 'SUBSCRIBED') update(); });
    const timer = setInterval(update, 3000);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    window.addEventListener('focus', update);
    return () => {
      request.current = null;
      clearInterval(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
      window.removeEventListener('focus', update);
      supabase.removeChannel(channel);
    };
  }, [channelId, refresh, supabase]);

  return { tables, connection, refresh };
}
