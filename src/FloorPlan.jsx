import React, { useCallback, useEffect, useRef, useState } from 'react';

export function useFloorPlan(supabase) {
  const [plan, setPlan] = useState(null);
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
    const { data, error } = await supabase.rpc('get_floor_plan').abortSignal(signal);
    if (request.current !== signal) return;
    request.current = null;
    setConnection(error || !data ? 'stale' : 'current');
    if (!error && data) setPlan(data);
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

  return { plan, connection, refresh };
}

export default function FloorPlan({ walls, tables, renderTable, onPoint, firstPoint, selectedWall }) {
  function pickPoint(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    onPoint({
      x: Math.round((event.clientX - bounds.left) / bounds.width * 1000),
      y: Math.round((event.clientY - bounds.top) / bounds.height * 1000),
    });
  }

  return <div className="floor-plan" aria-label="Croquis del salón">
    <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"
      className={onPoint ? 'drawing-surface' : undefined} onClick={onPoint ? pickPoint : undefined}>
      {walls.map((wall, index) => <line key={index} {...wall}
        className={index === selectedWall ? 'selected-wall' : undefined} vectorEffect="non-scaling-stroke" />)}
      {firstPoint && <circle cx={firstPoint.x} cy={firstPoint.y} r="12" />}
    </svg>
    {tables.filter(table => table.x !== null).map(table => <div className="table-position" key={table.id} style={{
      left: `${table.x / 10}%`, top: `${table.y / 10}%`,
      transform: `translate(-${table.x / 10}%, -${table.y / 10}%)`,
    }}>{renderTable(table)}</div>)}
  </div>;
}
