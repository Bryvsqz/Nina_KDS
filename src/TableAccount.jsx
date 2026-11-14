import React, { useRef, useState } from 'react';
import LoadingStatus from './LoadingStatus.jsx';
import useTableAccount from './useTableAccount.js';
import { formatMoney } from './money.js';

function BillLines({ bill }) {
  return <ul className="bill-lines">{bill.items.map(item => <li key={item.id}>
    <div className="bill-line-main"><span><strong>{item.quantity} × {item.dish_name}</strong>
      <span className="dish-price">{formatMoney(item.unit_price)} por unidad</span></span>
      <strong className="money">{formatMoney(item.subtotal)}</strong></div>
    {item.note && <span className="item-note">{item.note}</span>}
    {item.cancelled && <span className="help-text">Comanda cancelada · {item.quantity} de {item.ordered_quantity} porciones cobrables, según las entregas registradas.</span>}
  </li>)}</ul>;
}

export default function TableAccount({ supabase, tableId, readOnly, onChanged }) {
  const { account, connection, refresh } = useTableAccount(supabase, tableId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const paying = useRef(false);
  const openBill = account?.bills.find(bill => bill.status === 'open');
  const paidBills = account?.bills.filter(bill => bill.status === 'paid') ?? [];

  async function pay(bill) {
    if (paying.current || connection !== 'current' || !navigator.onLine) return;
    const zero = Number(bill.total) === 0;
    if (!window.confirm(`${zero ? '¿Cerrar sin cobro' : '¿Marcar como pagada'} la cuenta de ${account.table_name} por ${formatMoney(bill.total)}? La mesa seguirá ocupada hasta que la limpies y pulses Liberar mesa. Esta cuenta quedará cerrada para cambios.`)) return;
    paying.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const { error } = await supabase.rpc('mark_bill_paid', { p_bill_id: bill.id, p_expected_version: bill.version })
        .abortSignal(AbortSignal.timeout(8000));
      setNotice(error ? { warning: true, message: ['KD001', '42501'].includes(error.code) ? error.message
        : 'No se confirmó el pago. Revisa el estado actualizado antes de repetirlo.' }
        : { message: zero ? 'Cuenta cerrada sin cobro. Libera la mesa después de limpiarla.' : 'Cuenta pagada. Libera la mesa después de limpiarla.' });
    } catch {
      setNotice({ warning: true, message: 'No se confirmó el pago. Revisa el estado actualizado antes de repetirlo.' });
    } finally {
      await refresh();
      onChanged?.();
      paying.current = false;
      setBusy(false);
    }
  }

  return <section className="card table-account" aria-labelledby="account-heading">
    <h2 id="account-heading">Cuenta de la mesa</h2>
    {!account && connection === 'loading' && <LoadingStatus>Cargando cuenta…</LoadingStatus>}
    {connection === 'stale' && <p className="notice warning" role="status">La cuenta puede estar desactualizada. No se puede registrar el pago hasta recuperar la conexión.</p>}
    {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.message}</p>}
    {account && !account.enabled && <p>Las cuentas todavía no están activadas. El administrador puede prepararlas desde Editar menú.</p>}
    {account?.enabled && <>
      {openBill ? <>
        <h3>{paidBills.length ? 'Cuenta adicional pendiente' : 'Consumo pendiente'}</h3>
        <BillLines bill={openBill} />
        <div className="bill-total"><strong>Total pendiente</strong><strong className="money">{formatMoney(account.total_due)}</strong></div>
        {openBill.has_pending && <p className="help-text">Termina de preparar y entregar las comandas para poder cerrar esta cuenta.</p>}
        {!readOnly && <button disabled={busy || connection !== 'current' || openBill.has_pending}
          aria-busy={busy} onClick={() => pay(openBill)}>
          {busy ? 'Registrando…' : Number(openBill.total) === 0 ? 'Cerrar sin cobro' : 'Marcar como pagada'}
        </button>}
      </> : <p>{paidBills.length ? 'Todas las cuentas están saldadas. La mesa sigue ocupada hasta su limpieza y liberación.' : 'Todavía no hay consumo en esta mesa.'}</p>}
      {paidBills.length > 0 && <div className="paid-bills">
        <h3>Cuentas pagadas · {formatMoney(account.total_paid)}</h3>
        {paidBills.map((bill, index) => <details key={bill.id}>
          <summary>Cuenta {index + 1} · {formatMoney(bill.total)} · {Number(bill.total) === 0 ? 'Sin cobro' : 'Pagada'}</summary>
          <p className="help-text">{new Date(bill.paid_at).toLocaleString('es-PE')} · Cuenta cerrada</p>
          <BillLines bill={bill} />
        </details>)}
      </div>}
    </>}
  </section>;
}
