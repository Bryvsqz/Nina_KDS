import React, { useCallback, useEffect, useRef, useState } from 'react';
import { sortTables } from './useTables.js';
import { MENU_CATEGORIES } from './menuCategories.js';
import LoadingStatus from './LoadingStatus.jsx';
import { estimateTotal, formatMoney } from './money.js';
import Icon from './Icon.jsx';
import DishThumbnail from './DishThumbnail.jsx';
import { consolidateOrderNote } from './orderPresentation.js';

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
      let attempt;
      try { attempt = JSON.parse(localStorage.getItem(key)); } catch { continue; }
      if (!attempt?.id || !Array.isArray(attempt.lines)) continue;
      const destination = attempt.destination ?? (attempt.table ? 'table' : 'pickup');
      if (destination === 'table' && !attempt.table) continue;
      if (destination === 'pickup' && !attempt.reference) continue;
      if (destination !== 'table' && destination !== 'pickup') continue;
      return { ...attempt, destination, draftScope: attempt.draftScope ?? destination };
    }
  } catch {
    // Some browsers block access to local storage. Sending checks it explicitly.
  }
  return null;
}

function readDraft(key, fallback = 'table') {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (!saved || typeof saved !== 'object') return null;
    const lines = Array.isArray(saved.lines) ? saved.lines.filter(line =>
      typeof line?.id === 'string' && typeof line.dishId === 'string'
      && Number.isInteger(line.quantity) && line.quantity > 0) : [];
    return {
      destination: saved.destination === 'pickup' || saved.destination === 'table' ? saved.destination : fallback,
      table: typeof saved.table === 'string' ? saved.table : '',
      tableEpoch: typeof saved.tableEpoch === 'string' ? saved.tableEpoch : null,
      reference: typeof saved.reference === 'string' ? saved.reference : '',
      note: consolidateOrderNote(saved.note, lines),
      lines: lines.map(line => ({ id: line.id, dishId: line.dishId,
          name: typeof line.name === 'string' ? line.name : '',
          quantity: line.quantity })),
    };
  } catch {
    return null;
  }
}

export default function OrderDraft({ supabase, userId, tableSelection, onConfirmed }) {
  const storagePrefix = `kds:pending:${userId}:`;
  const draftPrefix = `kds:draft:${userId}:`;
  const draftScope = 'table';
  const draftKey = draftPrefix + draftScope;
  const [restored] = useState(() => {
    const shared = readDraft(draftKey);
    return shared ? { savedDraft: shared, scope: 'table' }
      : { savedDraft: readDraft(draftPrefix + 'pickup', 'pickup'), scope: 'pickup' };
  });
  const { savedDraft } = restored;
  const [pending, setPending] = useState(() => readPending(storagePrefix));
  const [destination, setDestination] = useState(savedDraft?.destination ?? 'table');
  const [tables, setTables] = useState([]);
  const [dishes, setDishes] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [catalogState, setCatalogState] = useState('loading');
  const [table, setTable] = useState(savedDraft?.table ?? '');
  const [tableEpoch, setTableEpoch] = useState(savedDraft?.tableEpoch ?? null);
  const [reference, setReference] = useState(savedDraft?.reference ?? '');
  const [note, setNote] = useState(savedDraft?.note ?? '');
  const [lines, setLines] = useState(savedDraft?.lines ?? []);
  const [message, setMessage] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  const [draftStorageError, setDraftStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  const sending = useRef(false);
  const destinationRef = useRef(null);
  const dishesRef = useRef(null);
  const pickup = (pending?.destination ?? destination) === 'pickup';

  useEffect(() => {
    if (pending) return;
    try {
      if (table || reference || note || lines.length) {
        localStorage.setItem(draftKey, JSON.stringify({ destination, table, tableEpoch, reference, note, lines }));
      } else {
        localStorage.removeItem(draftKey);
      }
      localStorage.removeItem(draftPrefix + 'pickup');
      setDraftStorageError(false);
    } catch {
      setDraftStorageError(true);
    }
  }, [destination, draftKey, draftPrefix, table, tableEpoch, reference, note, lines, pending]);

  useEffect(() => {
    if (tableSelection) {
      setDestination('table');
      setTable(tableSelection.id);
      setTableEpoch(tableSelection.last_released_at ?? null);
      setFormErrors(current => ({ ...current, destination: null }));
    }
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
    if (attempt.draftScope === 'table' || attempt.draftScope === 'pickup') {
      try { localStorage.removeItem(draftPrefix + attempt.draftScope); } catch {}
    }
    if (attempt.draftScope === draftScope || attempt.draftScope === restored.scope) {
      setTable('');
      setTableEpoch(null);
      setReference('');
      setNote('');
      setLines([]);
      setFormErrors({});
    }
    setMessage({ text: `Comanda confirmada · ${orderId}`, warning: false });
    onConfirmed?.({ orderId, destination: attempt.destination, tableId: attempt.table ?? null });
  }, [draftPrefix, draftScope, finishAttempt, onConfirmed, restored.scope]);

  useEffect(() => {
    let active = true;
    let loading = false;

    async function loadCatalog() {
      if (!navigator.onLine) {
        if (active) setCatalogState('error');
        return;
      }
      if (loading) return;
      loading = true;
      const signal = AbortSignal.timeout(8000);
      const [tableResult, dishResult] = await Promise.all([
        supabase.from('restaurant_tables').select('id,name,last_released_at').eq('active', true).order('name').abortSignal(signal),
        supabase.from('dishes').select('id,name,category,price,stock_quantity').eq('available', true).order('name').abortSignal(signal),
      ]);
      loading = false;
      if (!active) return;
      if (!navigator.onLine || tableResult.error || dishResult.error) {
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
    window.addEventListener('offline', loadCatalog);
    window.addEventListener('focus', loadCatalog);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', loadCatalog);
      window.removeEventListener('offline', loadCatalog);
      window.removeEventListener('focus', loadCatalog);
    };
  }, [supabase]);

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
      try {
        const { data, error } = await supabase.rpc('find_submitted_order', { p_request_id: pending.id })
          .abortSignal(AbortSignal.timeout(8000));
        if (!active || sending.current || version !== connectionVersion) return;
        if (data && !error) confirmAttempt(pending, data);
        else {
          setCanRetry(!error);
          if (!error) setMessage(null);
        }
      } catch {
        if (active && !sending.current && version === connectionVersion) setCanRetry(false);
      } finally {
        checking = false;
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

  function addDish(dish) {
    setFormErrors(current => ({ ...current, dishes: null }));
    const newLine = { id: newId(), dishId: dish.id, name: dish.name, quantity: 1 };
    setLines(current => {
      const matching = current.find(line => line.dishId === dish.id);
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
    setNote('');
    setLines([]);
    setMessage(null);
    setFormErrors({});
  }

  function changeDestination(nextDestination) {
    setDestination(nextDestination);
    setFormErrors(current => ({ ...current, destination: null }));
    setMessage(null);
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
    if (sending.current || !navigator.onLine) return;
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
    const sendsPickup = attempt.destination === 'pickup';
    const rpcDestination = sendsPickup
      ? { p_pickup_reference: attempt.reference }
      : { p_table_id: attempt.table, p_last_released_at: attempt.tableEpoch ?? null };
    const uncertain = { text: 'No se pudo confirmar el envío. Verificaremos el intento antes de ofrecerte reintentar.', warning: true };

    try {
      const { data, error } = await supabase.rpc(sendsPickup ? 'submit_pickup_order' : 'submit_order', {
        p_request_id: attempt.id,
        ...rpcDestination,
        p_note: attempt.note ?? null,
        p_items: attempt.lines.map(line => ({ dish_id: line.dishId, quantity: line.quantity, note: line.note })),
      }).abortSignal(AbortSignal.timeout(8000));

      if (data && !error) {
        confirmAttempt(attempt, data);
      } else if (['KD001', 'KD002', 'KD004', '42501'].includes(error?.code)) {
        finishAttempt(attempt);
        setDestination(attempt.destination);
        if (sendsPickup) setReference(attempt.reference);
        else {
          setTable(error.code === 'KD002' ? '' : attempt.table);
          setTableEpoch(error.code === 'KD002' ? null : attempt.tableEpoch ?? null);
          if (error.code === 'KD002') showFormErrors({ destination: error.message }, 'destination');
        }
        setNote(consolidateOrderNote(attempt.note, attempt.lines));
        setLines(attempt.lines.map(({ id, dishId, name, quantity }) => ({ id, dishId, name, quantity })));
        setMessage({ text: error.message, warning: true });
      } else {
        setMessage(uncertain);
      }
    } catch {
      setMessage(uncertain);
    } finally {
      sending.current = false;
      setBusy(false);
    }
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
      destination,
      draftScope,
      note: note.trim() || null,
      ...(pickup ? { reference: reference.trim() } : { table, tableEpoch, tableName: selectedTable.name }),
      lines: lines.map((line, index) => ({ ...line, name: selectedDishes[index].name, price: selectedDishes[index].price })),
    });
  }

  const draftLines = pending?.lines ?? lines;
  const draftTable = pending?.table ?? table;
  const draftTableName = pending?.tableName ?? tables.find(entry => entry.id === table)?.name;
  const draftReference = pending?.reference ?? reference;
  const estimatedTotal = estimateTotal(draftLines, dishes, Boolean(pending));
  const visibleDishes = selectedCategory === 'Todos' ? dishes : dishes.filter(dish => dish.category === selectedCategory);
  let productCount = 0;
  const quantities = new Map();
  for (const line of draftLines) {
    const item = quantities.get(line.dishId) ?? { firstLineId: line.id, quantity: 0 };
    item.quantity += line.quantity;
    quantities.set(line.dishId, item);
    productCount += line.quantity;
  }

  return <>
    <div className="sr-only">
      <h1>Nueva comanda</h1>
    </div>
    {!pending && (table || reference || note || lines.length > 0) && <div className="draft-save-state" role="status">
      <span>{draftStorageError ? 'No se pudo guardar el borrador en este dispositivo.' : 'Borrador guardado en este dispositivo.'}</span>
      <button className="text-button" onClick={discardDraft}>Descartar borrador</button>
    </div>}

    <div className="draft-layout">
      <fieldset className="draft-fields draft-catalog" disabled={Boolean(pending)}>
        <section className="draft-destination">
          <div className="draft-destination-head"><h2>Destino:</h2>
          <div className="destination-tabs" role="group" aria-label="Destino de la comanda">
            <button type="button" className={pickup ? 'secondary' : undefined} aria-pressed={!pickup}
              onClick={() => changeDestination('table')}>Mesa</button>
            <button type="button" className={pickup ? undefined : 'secondary'} aria-pressed={pickup}
              aria-label="Para llevar" onClick={() => changeDestination('pickup')}>Llevar</button>
          </div>
          <span><Icon name="clock" regular /> Directo a cocina</span></div>
          {pickup ? <>
            <label>Nombre o alias para el retiro
              <input ref={destinationRef} value={draftReference} maxLength={60} aria-invalid={Boolean(formErrors.destination)}
                aria-describedby={formErrors.destination ? 'destination-error' : undefined}
                onChange={event => { setReference(event.target.value); setFormErrors(current => ({ ...current, destination: null })); }} />
            </label>
          </> : <>
            <div className="draft-table-row" ref={destinationRef} tabIndex={-1} role="group" aria-label="Mesa activa"
              aria-describedby={formErrors.destination ? 'destination-error' : undefined}>
              <span>Mesa:</span>
              {tables.map(entry => <button type="button" key={entry.id} className={draftTable === entry.id ? undefined : 'secondary'}
                aria-pressed={draftTable === entry.id} onClick={() => {
                  setTable(entry.id);
                  setTableEpoch(entry.last_released_at ?? null);
                  setFormErrors(current => ({ ...current, destination: null }));
                }}>{entry.name}</button>)}
            </div>
          </>}
          {formErrors.destination && <p id="destination-error" className="field-error" role="alert">{formErrors.destination}</p>}
        </section>
        <section className="draft-products" ref={dishesRef} tabIndex={-1}>
          <h2 className="sr-only">Menú</h2>
          {catalogState === 'loading' && <LoadingStatus>Cargando catálogo…</LoadingStatus>}
          {catalogState === 'error' && <p className="notice warning" role="status">No se pudo actualizar el catálogo. Comprueba tu conexión.</p>}
          {formErrors.dishes && <p className="field-error" role="alert">{formErrors.dishes}</p>}
          <div className="menu-categories" aria-label="Categorías del menú">
            {['Todos', ...MENU_CATEGORIES].map(value => <button key={value} type="button"
              className={selectedCategory === value ? undefined : 'secondary'}
              aria-pressed={selectedCategory === value} onClick={() => setSelectedCategory(value)}>{value}</button>)}
          </div>
          <div className="product-list">
          {catalogState === 'ready' && !visibleDishes.length && <p>No hay productos disponibles.</p>}
          {visibleDishes.map(dish => {
            const { firstLineId, quantity = 0 } = quantities.get(dish.id) ?? {};
            return <div className="dish" key={dish.id}>
              <div className="dish-info"><DishThumbnail name={dish.name} /><div><span className="dish-category">{dish.category}</span><strong>{dish.name}</strong><span className="dish-price">{formatMoney(dish.price)}</span>
                {dish.stock_quantity != null && <span className="dish-stock">{dish.stock_quantity === 0 ? 'Agotado' : `${dish.stock_quantity} disponibles`}</span>}</div></div>
              <div className="counter">
                <button type="button" className="secondary" disabled={!firstLineId}
                  aria-label={`Quitar ${dish.name}`} onClick={() => changeQuantity(firstLineId, -1)}>−</button>
                <span>{quantity}</span>
                <button type="button" disabled={dish.stock_quantity != null && quantity >= dish.stock_quantity} aria-label={`Agregar ${dish.name}`} onClick={() => addDish(dish)}>+</button>
              </div>
            </div>;
          })}
          </div>
        </section>
      </fieldset>

      <section className="card draft-summary">
        {draftLines.length > 0 && <details className="draft-notes">
        <summary>Detalle de productos</summary>
        <fieldset className="draft-fields" disabled={Boolean(pending)}>
          {draftLines.map((line, index) => {
            const dish = dishes.find(entry => entry.id === line.dishId);
            const name = pending ? line.name : dish?.name ?? line.name;
            const unitPrice = pending ? line.price : dish?.price;
            const canAdd = dish && (dish.stock_quantity == null || quantities.get(dish.id).quantity < dish.stock_quantity);
            return <div className="draft-line" key={line.id}>
              <div className="dish line-header">
                <strong>{name}{!dish && !pending && catalogState === 'ready' && ' · No disponible'}</strong>
                <div className="counter">
                  <button className="secondary" aria-label={`Quitar una porción de ${name}, línea ${index + 1}`} onClick={() => changeQuantity(line.id, -1)}>−</button>
                  <span>{line.quantity}</span>
                  <button className="secondary" disabled={!canAdd} aria-label={`Sumar una porción de ${name}, línea ${index + 1}`} onClick={() => changeQuantity(line.id, 1)}>+</button>
                </div>
              </div>
              <p className="help-text">{formatMoney(unitPrice)} por unidad</p>
            </div>;
          })}
        </fieldset>
        </details>}
        <label className="draft-order-note">Nota de la comanda <span className="muted">(opcional)</span>
          <textarea rows="2" disabled={Boolean(pending)} value={pending ? consolidateOrderNote(pending.note, pending.lines) : note}
            onChange={event => setNote(event.target.value)} />
        </label>
        <div className="draft-total">
          <span><strong className="draft-target">{pickup ? 'LLEVAR' : draftTableName || 'MESA'}</strong> <span aria-live="polite">{productCount} {productCount === 1 ? 'plato seleccionado' : 'platos seleccionados'}</span></span>
          <strong><small>Total</small>{estimatedTotal === null ? 'Precio pendiente' : formatMoney(estimatedTotal)}</strong>
        </div>
        {pending && !busy && !message && <div className="notice warning" role="status">{canRetry
          ? 'Aún no se encuentra este envío. Puedes reintentar con los mismos datos.'
          : 'Envío por verificar. Se conservan los datos para comprobar el resultado al recuperar la conexión.'}</div>}
        {message && <div className={message.warning ? 'notice warning' : 'notice success'} role={message.warning ? 'alert' : 'status'}>{message.text}</div>}
        <button className="draft-submit" onClick={submit} aria-label={busy ? 'Enviando…' : pending ? 'Reintentar envío' : pickup ? 'Enviar pedido' : 'Enviar comanda'}
          disabled={busy || (pending ? !canRetry : catalogState === 'error' || draftLines.length === 0)} aria-busy={busy}>
          <Icon name="paper-plane" /> {busy ? 'Enviando…' : pending ? 'Reintentar envío' : 'Enviar a Cocina'}
        </button>
      </section>
    </div>
  </>;
}
