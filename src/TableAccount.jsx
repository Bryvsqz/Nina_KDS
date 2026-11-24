import React, { useEffect, useId, useRef, useState } from 'react';
import LoadingStatus from './LoadingStatus.jsx';
import useTableAccount from './useTableAccount.js';
import { formatMoney } from './money.js';
import Icon from './Icon.jsx';

function BillLines({ bill }) {
  return <ul className="bill-lines">{bill.items.map(item => <li key={item.id}>
    <div className="bill-line-main"><span><strong className="order-quantity">{item.quantity}x</strong> {item.dish_name}</span>
      <span className="bill-line-prices"><small>({formatMoney(item.unit_price)})</small> <strong className="money">{formatMoney(item.subtotal)}</strong></span></div>
    {item.note && <span className="item-note">{item.note}</span>}
    {item.cancelled && <span className="help-text">Comanda cancelada · {item.quantity} de {item.ordered_quantity} porciones cobrables, según las entregas registradas.</span>}
  </li>)}</ul>;
}

const paymentNotice = zero => zero ? 'Cuenta cerrada sin cobro. Mesa liberada.' : 'Pago registrado. Mesa liberada.';
const rejectedPaymentCodes = new Set(['KD001', 'KD002', '42501']);

export default function TableAccount({ supabase, table, opener, readOnly, onChanged, onClose }) {
  const { account, connection, refresh } = useTableAccount(supabase, table.id);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [unconfirmed, setUnconfirmed] = useState(null);
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const paying = useRef(false);
  const headingId = useId();
  const openBill = account?.bills.find(bill => bill.status === 'open');
  const paidBills = account?.bills.filter(bill => bill.status === 'paid') ?? [];

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    closeButton.current.focus();
    return () => {
      if (element.open) element.close();
      if (opener?.isConnected) opener.focus();
    };
  }, [opener]);

  useEffect(() => {
    if (!unconfirmed || connection !== 'current' || busy) return undefined;
    let active = true;
    let checking = false;

    async function checkPayment() {
      if (checking || !navigator.onLine) return;
      checking = true;
      try {
        const { data, error } = await supabase.from('table_bills')
          .select('id,status,visit_id,visit:table_visits(closed_at)')
          .eq('id', unconfirmed.billId).maybeSingle().abortSignal(AbortSignal.timeout(8000));
        if (!active || error || data?.visit_id !== unconfirmed.visitId || !data.visit) return;
        if (data.status === 'paid' && data.visit.closed_at) {
          setNotice({ message: paymentNotice(unconfirmed.zero) });
        } else if (data.status === 'open' && data.visit.closed_at === null) {
          setNotice({ warning: true, message: 'El pago sigue pendiente. Revisa la cuenta antes de volver a cobrar.' });
        } else return;
        setUnconfirmed(null);
        refresh();
        onChanged?.();
      } catch {
        // Keep the attempt blocked until a successful lookup resolves it.
      } finally {
        checking = false;
      }
    }

    checkPayment();
    const timer = setInterval(checkPayment, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [busy, connection, onChanged, refresh, supabase, unconfirmed]);

  async function pay(bill) {
    if (paying.current || unconfirmed || !account.visit_id || connection !== 'current' || !navigator.onLine) return;
    const zero = Number(bill.total) === 0;
    if (!window.confirm(`${zero ? '¿Cerrar sin cobro' : '¿Cobrar'} ${formatMoney(bill.total)} en ${table.name} y liberar la mesa?`)) return;
    const attempt = { billId: bill.id, visitId: account.visit_id, zero };
    paying.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const { data, error } = await supabase.rpc('pay_and_release_table', {
        p_bill_id: bill.id, p_visit_id: attempt.visitId, p_expected_version: bill.version,
      }).abortSignal(AbortSignal.timeout(8000));
      if (!error && data) setNotice({ message: paymentNotice(zero) });
      else if (rejectedPaymentCodes.has(error?.code)) setNotice({ warning: true, message: error.message });
      else setUnconfirmed(attempt);
    } catch {
      setUnconfirmed(attempt);
    } finally {
      await refresh();
      onChanged?.();
      paying.current = false;
      setBusy(false);
    }
  }

  function dismiss() {
    if (!paying.current) onClose();
  }

  return <dialog ref={dialog} className="account-dialog" aria-labelledby={headingId}
    onCancel={event => { event.preventDefault(); dismiss(); }}
    onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
    <section className="table-account">
      <div className="dialog-head">
        <span className="account-destination">{table.name}</span>
        <div><h2 id={headingId} aria-label="Cuenta de la mesa">Cuenta de {table.name}</h2><p>Detalle de comandas acumuladas</p></div>
        <button type="button" className="secondary dialog-close" ref={closeButton} aria-label="Cerrar cuenta"
          disabled={busy} onClick={dismiss}><Icon name="xmark" /></button>
      </div>
      {!account && connection === 'loading' && <LoadingStatus>Cargando cuenta…</LoadingStatus>}
      {connection === 'stale' && <p className="notice warning" role="status">
        La cuenta puede estar desactualizada. El pago estará disponible al recuperar la conexión.
      </p>}
      {notice && <p className={notice.warning ? 'notice warning' : 'notice success'} role={notice.warning ? 'alert' : 'status'}>{notice.message}</p>}
      {unconfirmed && <p className="notice warning" role="status">Verificando si el pago quedó registrado.</p>}
      {account && !account.enabled && <p>El administrador puede activar las cuentas desde Editar menú.</p>}
      {account?.enabled && <>
        {openBill ? <>
          <h3 className="sr-only">{paidBills.length ? 'Cuenta adicional pendiente' : 'Consumo pendiente'}</h3>
          <BillLines bill={openBill} />
          <footer className="bill-footer">
          <div className="bill-total"><strong>Total a pagar</strong><strong className="money">{formatMoney(account.total_due)}</strong></div>
          {openBill.has_pending && <p className="help-text">Termina de preparar y entregar las comandas antes de cobrar.</p>}
          <div className="bill-actions"><button type="button" className="secondary" disabled={busy} onClick={dismiss}>Cerrar</button>
          {!readOnly && <button className="pay-action" disabled={busy || Boolean(unconfirmed) || connection !== 'current' || openBill.has_pending || !account.visit_id}
            aria-busy={busy} onClick={() => pay(openBill)}>
            <Icon name="check" /> {busy ? 'Registrando…' : Number(openBill.total) === 0 ? 'Cerrar sin cobro' : 'Cobrar y liberar'}
          </button>}</div></footer>
        </> : !notice && !unconfirmed && <p>{paidBills.length ? 'Todas las cuentas están saldadas.' : 'Todavía no hay consumo en esta mesa.'}</p>}
        {paidBills.length > 0 && <div className="paid-bills">
          <h3>Cuentas pagadas · {formatMoney(account.total_paid)}</h3>
          {paidBills.map((bill, index) => <details key={bill.id}>
            <summary>Cuenta {index + 1} · {formatMoney(bill.total)} · {Number(bill.total) === 0 ? 'Sin cobro' : 'Pagada'}</summary>
            <p className="help-text">{new Date(bill.paid_at).toLocaleString('es-PE')} · Cuenta cerrada</p>
            <BillLines bill={bill} />
          </details>)}
        </div>}
        </>}
    </section>
  </dialog>;
}
