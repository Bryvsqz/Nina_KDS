import React, { useEffect, useState } from 'react';
import { formatMoney } from './money.js';
import { formatElapsed } from './orderPresentation.js';
import LoadingStatus from './LoadingStatus.jsx';

const lima = 'America/Lima';
const pageSize = 50;
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: lima, year: 'numeric', month: '2-digit', day: '2-digit' });
const localTime = new Intl.DateTimeFormat('es-PE', { timeZone: lima, dateStyle: 'short', timeStyle: 'short' });
const channelNames = { table: 'Salón', pickup: 'Para llevar' };

function ProductTotals({ title, products }) {
  return <section className="card sales-block">
    <h2>{title}</h2>
    {products.length ? <ul className="sales-list">
      {products.map(product => <li key={product.dish_id}>
        <span>{product.name}<small>{product.units} unidades</small></span><strong>{formatMoney(product.total)}</strong>
      </li>)}
    </ul> : <p>Sin productos cobrados en este período.</p>}
  </section>;
}

function Receipts({ report, offset, setOffset }) {
  return <section className="card sales-block">
    <h2>Detalle de cobros</h2>
    {report.receipts.length ? report.receipts.map(receipt => <details className="sales-receipt" key={`${receipt.channel}:${receipt.id}`}>
      <summary><span>{receipt.reference} · {channelNames[receipt.channel]}
        <small><time dateTime={receipt.paid_at}>{localTime.format(new Date(receipt.paid_at))}</time></small>
      </span><strong>{formatMoney(receipt.total)}</strong></summary>
      {receipt.items.length ? <ul className="sales-list">
        {receipt.items.map(item => <li key={item.id}><span>{item.quantity} × {item.name}<small>{formatMoney(item.unit_price)} por unidad</small></span>
          <strong>{formatMoney(item.total)}</strong></li>)}
      </ul> : <p>Cuenta cerrada sin consumo cobrable.</p>}
    </details>) : <p>No hay cobros registrados en este período.</p>}
    {(offset > 0 || offset + pageSize < report.summary.count) && <div className="sales-pagination">
      <button className="secondary" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)}>Anterior</button>
      <span>{offset + 1}–{offset + report.receipts.length} de {report.summary.count}</span>
      <button className="secondary" disabled={offset + pageSize >= report.summary.count} onClick={() => setOffset(offset + pageSize)}>Siguiente</button>
    </div>}
  </section>;
}

export default function Sales({ supabase }) {
  const [range, setRange] = useState(() => {
    const today = localDate.format(new Date());
    return { from: today, to: today };
  });
  const [applied, setApplied] = useState(range);
  const [offset, setOffset] = useState(0);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    supabase.rpc('sales_report', { p_from: applied.from, p_to: applied.to, p_offset: offset })
      .abortSignal(AbortSignal.timeout(8000)).then(({ data, error: failure }) => {
        if (!active) return;
        setReport(failure ? null : data);
        if (failure || !data) setError('No se pudieron cargar las ventas. Revisa la conexión y vuelve a consultar.');
        setLoading(false);
      }).catch(() => {
        if (active) {
          setReport(null);
          setError('No se pudieron cargar las ventas. Revisa la conexión y vuelve a consultar.');
          setLoading(false);
        }
      });
    return () => { active = false; };
  }, [applied, offset, supabase]);

  function apply(next) {
    setOffset(0);
    setApplied({ ...next });
  }

  return <section className="sales-view" aria-labelledby="sales-heading">
    <h1 id="sales-heading">Ventas</h1>
    <form className="card sales-filter" onSubmit={event => { event.preventDefault(); apply(range); }}>
      <label>Desde<input type="date" required value={range.from} onChange={event => setRange({ ...range, from: event.target.value })} /></label>
      <label>Hasta<input type="date" required min={range.from} value={range.to} onChange={event => setRange({ ...range, to: event.target.value })} /></label>
      <button type="button" className="secondary" onClick={() => {
        const today = localDate.format(new Date());
        const next = { from: today, to: today };
        setRange(next);
        apply(next);
      }}>Hoy</button>
      <button disabled={!range.from || !range.to || range.from > range.to}>Consultar</button>
    </form>
    {loading && <LoadingStatus>Cargando ventas…</LoadingStatus>}
    {error && <p className="notice warning" role="alert">{error}</p>}
    {!loading && report && <>
      <dl className="sales-metrics">
        <div className="card"><dt>Total cobrado</dt><dd>{formatMoney(report.summary.total)}</dd></div>
        <div className="card"><dt>Cobros</dt><dd>{report.summary.count}</dd></div>
        <div className="card"><dt>Ticket promedio</dt><dd>{report.summary.average_ticket == null ? '—' : formatMoney(report.summary.average_ticket)}</dd></div>
        <div className="card"><dt>Salón</dt><dd>{formatMoney(report.summary.table_total)}</dd></div>
        <div className="card"><dt>Para llevar</dt><dd>{formatMoney(report.summary.pickup_total)}</dd></div>
      </dl>
      <section className="card sales-block">
        <h2>Preparación</h2>
        <dl className="sales-preparation">
          <div><dt>Promedio hasta quedar lista</dt><dd>{report.preparation.average_seconds == null ? '—' : formatElapsed(report.preparation.average_seconds)}</dd></div>
          <div><dt>Listas en 25 minutos o menos</dt><dd>{report.preparation.on_time_pct == null ? '—' : `${report.preparation.on_time_pct}%`}</dd></div>
        </dl>
        <p>{report.preparation.count} {report.preparation.count === 1 ? 'comanda medida' : 'comandas medidas'} de las creadas en el período.</p>
      </section>
      <section className="card sales-block"><h2>Ventas por día</h2>
        {report.days.length ? <ul className="sales-list">{report.days.map(day => <li key={day.day}>
          <span>{day.day}<small>{day.count} cobros</small></span><strong>{formatMoney(day.total)}</strong></li>)}</ul>
          : <p>Sin cobros en el rango seleccionado.</p>}
      </section>
      <Receipts report={report} offset={offset} setOffset={setOffset} />
      <ProductTotals title="Productos por unidades" products={report.top_units} />
      <ProductTotals title="Productos por importe" products={report.top_amount} />
    </>}
  </section>;
}
