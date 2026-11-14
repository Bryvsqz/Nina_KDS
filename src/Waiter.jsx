import React, { useCallback, useEffect, useRef, useState } from 'react';
import { sortTables } from './useTables.js';
import { MENU_CATEGORIES } from './menuCategories.js';
import LoadingStatus from './LoadingStatus.jsx';
import { estimateTotal, formatMoney } from './money.js';

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // Allow testing on a phone over the local Vite server's HTTP address.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readPending(prefix) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const attempt = JSON.parse(localStorage.getItem(key));
      if (attempt?.id && Array.isArray(attempt.lines)) return attempt;
    }
  } catch {
    // Some browsers block access to local storage. Sending checks it explicitly.
  }
  return null;
}

function readDraft(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved || typeof saved !== 'object') return null;
    return {
      table: typeof saved.table === 'string' ? saved.table : '',
      tableEpoch: typeof saved.tableEpoch === 'string' ? saved.tableEpoch : null,
      reference: typeof saved.reference === 'string' ? saved.reference : '',
      lines: Array.isArray(saved.lines) ? saved.lines.filter(line =>
        typeof line?.id === 'string' && typeof line.dishId === 'string'
        && Number.isInteger(line.quantity) && line.quantity > 0)
        .map(line => ({ id: line.id, dishId: line.dishId,
          name: typeof line.name === 'string' ? line.name : '',
          quantity: line.quantity,
          note: typeof line.note === 'string' ? line.note : '' })) : [],
    };
  } catch {
    return null;
  }
}

export default function OrderDraft({ supabase, userId, pickup = false, tableSelection, onConfirmed }) {
  const storagePrefix = `kds:pending:${userId}:`;
  const draftKey = `kds:draft:${userId}:${pickup ? 'pickup' : 'table'}`;
  const [savedDraft] = useState(() => readDraft(draftKey));
  const [pending, setPending] = useState(() => readPending(storagePrefix));
  const [tables, setTables] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('Platos');
  const [catalogState, setCatalogState] = useState('loading');
  const [table, setTable] = useState(savedDraft?.table ?? '');
  const [tableEpoch, setTableEpoch] = useState(savedDraft?.tableEpoch ?? null);
  const [reference, setReference] = useState(savedDraft?.reference ?? '');
  const [lines, setLines] = useState(savedDraft?.lines ?? []);
  const [message, setMessage] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  const [draftStorageError, setDraftStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const sending = useRef(false);
  const destinationRef = useRef(null);
  const dishesRef = useRef(null);

  useEffect(() => {
    if (pending) return;
    try {
      if (table || reference || lines.length) {
        localStorage.setItem(draftKey, JSON.stringify({ table, tableEpoch, reference, lines }));
      } else {
        localStorage.removeItem(draftKey);
      }
      setDraftStorageError(false);
    } catch {
      setDraftStorageError(true);
    }
  }, [draftKey, table, tableEpoch, reference, lines, pending]);

  useEffect(() => {
    if (tableSelection) { setTable(tableSelection.id); setTableEpoch(tableSelection.last_released_at ?? null); }
  }, [tableSelection]);

  const finishAttempt = useCallback((attempt) => {
    let next = null;
    try {
      localStorage.removeItem(storagePrefix + attempt.id);
      next = readPending(storagePrefix);
    } catch {
      // The server has resolved this attempt even if browser storage is blocked.
    }
    setPending(next);
    setCanRetry(false);
  }, [storagePrefix]);

  const confirmAttempt = useCallback((attempt, orderId) => {
    finishAttempt(attempt);
    try { localStorage.removeItem(draftKey); } catch {}
    if (pickup) setReference('');
    else setTable('');
    setTableEpoch(null);
    setLines([]);
    setFormErrors({});
    setMessage({ text: `Comanda confirmada · ${orderId}`, warning: false });
    onConfirmed?.();
  }, [draftKey, finishAttempt, onConfirmed, pickup]);

  useEffect(() => {
    let active = true;
    let loading = false;

    async function loadCatalog() {
      if (loading) return;
      if (!navigator.onLine) {
        if (active) setCatalogState('error');
        return;
      }
      loading = true;
      const signal = AbortSignal.timeout(8000);
      const [tableResult, dishResult] = await Promise.all([
        pickup ? { data: [] } : supabase.from('restaurant_tables').select('id,name,last_released_at').eq('active', true).order('name').abortSignal(signal),
        supabase.from('dishes').select('id,name,category,price').eq('available', true).order('name').abortSignal(signal),
      ]);
      loading = false;
      if (!active) return;
      if (tableResult.error || dishResult.error) {
        setCatalogState('error');
        return;
      }
      setTables(sortTables(tableResult.data));
      setDishes(dishResult.data);
      setCatalogState('ready');
    }

    loadCatalog();
    const timer = setInterval(loadCatalog, 5000);
    window.addEventListener('online', loadCatalog);
    window.addEventListener('focus', loadCatalog);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', loadCatalog);
      window.removeEventListener('focus', loadCatalog);
    };
  }, [supabase, pickup]);

  useEffect(() => {
    if (!pending || busy) return;
    let active = true;
    let checking = false;
    let connectionVersion = 0;

    function markOffline() {
      connectionVersion += 1;
      setCanRetry(false);
    }

    async function verify() {
      if (checking || sending.current || !navigator.onLine) return;
      checking = true;
      const version = connectionVersion;
      const { data, error } = await supabase.rpc('find_submitted_order', { p_request_id: pending.id })
        .abortSignal(AbortSignal.timeout(8000));
      checking = false;
      if (!active || sending.current || version !== connectionVersion) return;
      if (data && !error) confirmAttempt(pending, data);
      else {
        setCanRetry(!error);
        if (!error) setMessage(null);
      }
    }

    verify();
    const timer = setInterval(verify, 3000);
    window.addEventListener('online', verify);
    window.addEventListener('offline', markOffline);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', verify);
      window.removeEventListener('offline', markOffline);
    };
  }, [busy, confirmAttempt, pending, supabase]);

  function addDish(dish, separateLine = false) {
    setFormErrors(current => ({ ...current, dishes: null }));
    const newLine = { id: newId(), dishId: dish.id, name: dish.name, quantity: 1, note: '' };
    setLines(current => {
      const matching = separateLine ? null : current.find(line => line.dishId === dish.id && !line.note.trim());
      if (!matching) return [...current, newLine];
      return current.map(line => line.id === matching.id ? { ...line, quantity: line.quantity + 1 } : line);
    });
  }

  function changeQuantity(id, delta) {
    setLines(current => current.map(line => line.id === id ? { ...line, quantity: line.quantity + delta } : line)
      .filter(line => line.quantity > 0));
  }

  function discardDraft() {
    if (!window.confirm('¿Descartar el borrador de esta comanda?')) return;
    setTable('');
    setTableEpoch(null);
    setReference('');
    setLines([]);
    setMessage(null);
    setFormErrors({});
  }

  function showFormErrors(errors, target) {
    setFormErrors(errors);
    requestAnimationFrame(() => {
      const element = target === 'destination' ? destinationRef.current : dishesRef.current;
      element?.focus();
      element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  }

  async function send(attempt) {
    if (sending.current) return;
    try {
      localStorage.setItem(storagePrefix + attempt.id, JSON.stringify(attempt));
    } catch {
      setMessage({ text: 'Activa el almacenamiento del navegador para conservar el intento antes de enviarlo.', warning: true });
      return;
    }

    sending.current = true;
    setPending(attempt);
    setCanRetry(false);
    setBusy(true);
    setMessage(null);
    const destination = pickup
      ? { p_pickup_reference: attempt.reference }
      : { p_table_id: attempt.table, p_last_released_at: attempt.tableEpoch ?? null };
    const { data, error } = await supabase.rpc(pickup ? 'submit_pickup_order' : 'submit_order', {
      p_request_id: attempt.id,
      ...destination,
      p_items: attempt.lines.map(line => ({ dish_id: line.dishId, quantity: line.quantity, note: line.note })),
    }).abortSignal(AbortSignal.timeout(8000));

    if (data && !error) {
      confirmAttempt(attempt, data);
    } else if (error?.code === 'KD001' || error?.code === 'KD002') {
      finishAttempt(attempt);
      if (pickup) setReference(attempt.reference);
      else {
        setTable(error.code === 'KD002' ? '' : attempt.table);
        setTableEpoch(error.code === 'KD002' ? null : attempt.tableEpoch ?? null);
        if (error.code === 'KD002') showFormErrors({ destination: error.message }, 'destination');
      }
      setLines(attempt.lines);
      setMessage({ text: error.message, warning: true });
    } else {
      setMessage({ text: 'No se pudo confirmar el envío. Comprueba la conexión; verificaremos el intento antes de ofrecerte reintentar.', warning: true });
    }
    sending.current = false;
    setBusy(false);
  }

  function submit() {
    if (pending) {
      if (canRetry && navigator.onLine) send(pending);
      return;
    }
    const selectedTable = tables.find(entry => entry.id === table);
    const errors = {};
    if (pickup ? !reference.trim() : !selectedTable) {
      errors.destination = pickup ? 'Escribe el nombre o alias para identificar el retiro.' : 'Selecciona una mesa activa.';
    }
    if (!lines.length) errors.dishes = 'Agrega al menos un producto.';
    if (Object.keys(errors).length) {
      showFormErrors(errors, errors.destination ? 'destination' : 'dishes');
      return;
    }
    const selectedDishes = lines.map(line => dishes.find(dish => dish.id === line.dishId));
    if (selectedDishes.some(dish => !dish)) {
      showFormErrors({ dishes: 'Quita los productos que ya no están disponibles antes de enviar.' }, 'dishes');
      return;
    }
    setFormErrors({});
    send({
      id: newId(),
      ...(pickup ? { reference: reference.trim() } : { table, tableEpoch, tableName: selectedTable.name }),
      lines: lines.map((line, index) => ({ ...line, name: selectedDishes[index].name, price: selectedDishes[index].price })),
    });
  }

  const draftLines = pending?.lines ?? lines;
  const draftTable = pending?.table ?? table;
  const draftTableName = pending?.tableName ?? tables.find(entry => entry.id === table)?.name;
  const draftReference = pending?.reference ?? reference;
  const estimatedTotal = estimateTotal(draftLines, dishes, Boolean(pending));

  return <>
    <div className="heading">
      <span className="eyebrow">OPERACIÓN</span>
      <h1>{pickup ? 'Nuevo pedido para llevar' : 'Nueva comanda'}</h1>
      <p>{pickup ? 'Registra los pedidos recibidos por WhatsApp con un nombre corto o un alias.'
        : 'Selecciona una mesa y agrega productos al pedido.'}</p>
    </div>
    {!pending && (table || reference || lines.length > 0) && <div className="draft-save-state" role="status">
      <span>{draftStorageError ? 'No se pudo guardar el borrador en este dispositivo.' : 'Borrador guardado en este dispositivo.'}</span>
      <button className="text-button" onClick={discardDraft}>Descartar borrador</button>
    </div>}

    <fieldset className="draft-fields" disabled={Boolean(pending)}>
      {pickup ? <section className="card">
        <h2>1. Retiro</h2>
        <label>Nombre o alias para el retiro
          <input ref={destinationRef} value={draftReference} maxLength={60} aria-invalid={Boolean(formErrors.destination)}
            aria-describedby={formErrors.destination ? 'destination-error' : undefined}
            onChange={event => { setReference(event.target.value); setFormErrors(current => ({ ...current, destination: null })); }} />
        </label>
        {formErrors.destination && <p id="destination-error" className="field-error" role="alert">{formErrors.destination}</p>}
      </section> : <section className="card">
        <h2>1. Mesa</h2>
        <label htmlFor="table">Mesa activa</label>
        <select id="table" ref={destinationRef} value={draftTable} aria-invalid={Boolean(formErrors.destination)}
          aria-describedby={formErrors.destination ? 'destination-error' : undefined}
          onChange={event => {
            setTable(event.target.value);
            setTableEpoch(tables.find(entry => entry.id === event.target.value)?.last_released_at ?? null);
            setFormErrors(current => ({ ...current, destination: null }));
          }}>
          <option value="">Seleccionar mesa</option>
          {draftTable && !tables.some(entry => entry.id === draftTable) && <option value={draftTable} disabled>{draftTableName || 'Mesa no disponible'}</option>}
          {tables.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select>
        {formErrors.destination && <p id="destination-error" className="field-error" role="alert">{formErrors.destination}</p>}
      </section>}
      <section className="card" ref={dishesRef} tabIndex={-1}>
        <h2>2. Menú</h2>
        {catalogState === 'loading' && <LoadingStatus>Cargando catálogo…</LoadingStatus>}
        {catalogState === 'error' && <p className="notice warning" role="status">No se pudo actualizar el catálogo. Comprueba tu conexión.</p>}
        {formErrors.dishes && <p className="field-error" role="alert">{formErrors.dishes}</p>}
        <div className="menu-categories" aria-label="Categorías del menú">
          {MENU_CATEGORIES.map(value => <button key={value} type="button"
            className={selectedCategory === value ? undefined : 'secondary'}
            aria-pressed={selectedCategory === value} onClick={() => setSelectedCategory(value)}>{value}</button>)}
        </div>
        {catalogState === 'ready' && !dishes.some(dish => dish.category === selectedCategory) &&
          <p>No hay productos disponibles en {selectedCategory}.</p>}
        {dishes.filter(dish => dish.category === selectedCategory).map(dish => <div className="dish" key={dish.id}>
          <div><strong>{dish.name}</strong><span className="dish-price">{formatMoney(dish.price)}</span></div>
          <button className="secondary" aria-label={`Agregar ${dish.name}`} onClick={() => addDish(dish)}>Agregar</button>
        </div>)}
      </section>
    </fieldset>

    <section className="card">
      <h2>3. Revisa y envía</h2>
      <p><strong>{pickup ? draftReference || 'Referencia pendiente' : draftTableName || 'Mesa pendiente'}</strong></p>
      {draftLines.length === 0 && <p>Agrega productos para ver el resumen.</p>}
      <fieldset className="draft-fields" disabled={Boolean(pending)}>
        {draftLines.map((line, index) => {
          const dish = dishes.find(entry => entry.id === line.dishId);
          const name = pending ? line.name : dish?.name ?? line.name;
          const unitPrice = pending ? line.price : dish?.price;
          return <div className="draft-line" key={line.id}>
            <div className="dish line-header">
              <strong>{name}{!dish && !pending && catalogState === 'ready' && ' · No disponible'}</strong>
              <div className="counter">
                <button className="secondary" aria-label={`Quitar una porción de ${name}, línea ${index + 1}`} onClick={() => changeQuantity(line.id, -1)}>−</button>
                <span>{line.quantity}</span>
                <button className="secondary" disabled={!dish} aria-label={`Sumar una porción de ${name}, línea ${index + 1}`} onClick={() => changeQuantity(line.id, 1)}>+</button>
              </div>
            </div>
            <p className="help-text">{formatMoney(unitPrice)} por unidad</p>
            <label>Indicaciones <span className="muted">(opcional)</span>
              <textarea rows="2" value={line.note} aria-label={`Indicaciones para ${name}, línea ${index + 1}`} onChange={event => {
                const note = event.target.value;
                setLines(current => current.map(entry => entry.id === line.id ? { ...entry, note } : entry));
              }} />
            </label>
            {dish && !pending && <button className="secondary" onClick={() => addDish(dish, true)}>Otra línea de {name}</button>}
          </div>;
        })}
      </fieldset>
      {draftLines.length > 0 && <div className="draft-total">
        <strong>Total estimado</strong><strong>{estimatedTotal === null ? 'Precio pendiente' : formatMoney(estimatedTotal)}</strong>
        <p className="help-text">Se registra el precio vigente al enviar la comanda.</p>
      </div>}
      {pending && !busy && !message && <div className="notice warning" role="status">{canRetry
        ? 'Aún no se encuentra este envío. Puedes reintentar con los mismos datos.'
        : 'Envío por verificar. Se conservan los datos para comprobar el resultado al recuperar la conexión.'}</div>}
      {message && <div className={message.warning ? 'notice warning' : 'notice success'} role={message.warning ? 'alert' : 'status'}>{message.text}</div>}
      <button onClick={submit} disabled={busy || (Boolean(pending) && !canRetry)} aria-busy={busy}>
        {busy ? 'Enviando…' : pending ? 'Reintentar envío' : pickup ? 'Enviar pedido' : 'Enviar comanda'}
      </button>
    </section>
  </>;
}
