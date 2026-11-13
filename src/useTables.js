import { useCallback, useEffect, useRef, useState } from 'react';

const byNumber = new Intl.Collator('es-PE', { numeric: true, sensitivity: 'base' });

export function sortTables(tables) {
  return [...tables].sort((a, b) => byNumber.compare(a.name, b.name));
}

export default function useTables(supabase) {
  const [tables, setTables] = useState(null);
  const [connection, setConnection] = useState('loading');
  const request = useRef(null);

  const refresh = useCallback(async (force = false) => {
    if (!navigator.onLine) {
      request.current = null;
      setConnection('stale');
      return;
    }
    if (request.current && !force) return;
    const signal = AbortSignal.timeout(8000);
    request.current = signal;
    const { data, error } = await supabase.from('restaurant_tables')
      .select('id,name,occupied,last_released_at').eq('active', true).abortSignal(signal);
    if (request.current !== signal) return;
    request.current = null;
    setConnection(error || !data ? 'stale' : 'current');
    if (!error && data) setTables(sortTables(data));
  }, [supabase]);

  useEffect(() => {
    const update = () => refresh();
    refresh();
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
    };
  }, [refresh]);

  return { tables, connection, refresh };
}
