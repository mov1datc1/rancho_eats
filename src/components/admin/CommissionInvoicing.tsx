// CFDI (Facturapi) for commission receipts: business tax data, issuer settings and one invoice per receipt.
// All Facturapi calls go through the commission-invoices edge function; the secret key never reaches the browser.
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { formatMoney } from '../../lib/adminPeriods';

export type CommissionInvoice = {
  id: string; payment_id: string; restaurant_id: string;
  status: 'issuing' | 'valid' | 'failed' | 'canceled';
  livemode: boolean | null; facturapi_id: string | null; cfdi_uuid: string | null;
  series: string | null; folio_number: number | null; total: number; subtotal: number; iva: number;
  payment_form: string; customer: { legal_name: string; tax_id: string }; cancellation_status: string | null;
  email_sent_at: string | null; error: string | null; created_at: string;
};
type TaxProfile = { restaurant_id: string; legal_name: string; tax_id: string; tax_system: string; zip: string; email: string | null };

export const TAX_SYSTEMS: [string, string][] = [
  ['601', 'General de Ley Personas Morales'], ['603', 'Personas Morales con Fines no Lucrativos'],
  ['605', 'Sueldos y Salarios'], ['606', 'Arrendamiento'], ['612', 'Personas Físicas con Actividades Empresariales y Profesionales'],
  ['620', 'Sociedades Cooperativas de Producción'], ['621', 'Incorporación Fiscal'], ['622', 'Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras'],
  ['625', 'Actividades Empresariales con ingresos a través de Plataformas Tecnológicas'], ['626', 'Régimen Simplificado de Confianza (RESICO)'],
];
const PAYMENT_FORMS: [string, string][] = [['01', 'Efectivo'], ['03', 'Transferencia electrónica'], ['02', 'Cheque nominativo'], ['04', 'Tarjeta de crédito'], ['28', 'Tarjeta de débito']];
const RPC_ERRORS: Record<string, string> = {
  invalid_tax_id: 'El RFC no es válido. Revisa la Constancia de Situación Fiscal.',
  tax_system_mismatch: 'El régimen no corresponde al tipo de RFC (12 caracteres = empresa, 13 = persona física).',
  not_authorized: 'Solo la administración de PideYa puede cambiar esto.',
};
const rpcMessage = (e: any) => Object.entries(RPC_ERRORS).find(([k]) => String(e?.message ?? '').includes(k))?.[1]
  ?? (String(e?.message ?? '').includes('check constraint') ? 'Revisa los datos: nombre, código postal (5 dígitos) y correo.' : 'No se pudo guardar. Reintenta.');

/** Calls the edge function and turns its error body into a readable message. */
async function invoiceAction<T = any>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('commission-invoices', { body });
  if (error) {
    const detail = await (error as any).context?.json?.().catch(() => null);
    throw new Error(detail?.message || 'No se pudo conectar con el servicio de facturación.');
  }
  return data as T;
}

const invoiceLabel = (i: CommissionInvoice) => `${i.series ?? ''}${i.folio_number ?? ''}` || 'Sin folio';

/** Latest invoice per receipt for the receipts on screen. */
export function useCommissionInvoices(paymentIds: string[]) {
  const [invoices, setInvoices] = useState<Record<string, CommissionInvoice>>({});
  const key = paymentIds.join(',');
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    if (!paymentIds.length) { setInvoices({}); return; }
    const r = await supabase.from('commission_invoices').select('*').in('payment_id', paymentIds).order('created_at', { ascending: false });
    if (n !== seq.current || r.error) return;
    const latest: Record<string, CommissionInvoice> = {};
    for (const row of (r.data ?? []) as CommissionInvoice[]) {
      const prev = latest[row.payment_id];
      // An active invoice (issuing / valid) wins over older failed or canceled attempts.
      if (!prev || (!['issuing', 'valid'].includes(prev.status) && ['issuing', 'valid'].includes(row.status))) latest[row.payment_id] = row;
    }
    setInvoices(latest);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const put = (row: CommissionInvoice) => setInvoices(prev => ({ ...prev, [row.payment_id]: row }));
  return { invoices, reload: load, put };
}

/** Status + actions for one commission receipt. */
export function InvoiceCell({ payment, invoice, onChange }: { payment: any; invoice?: CommissionInvoice; onChange: (row?: CommissionInvoice) => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [dialog, setDialog] = useState<'issue' | 'cancel' | null>(null);
  const run = async (body: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { const r = await invoiceAction<{ invoice: CommissionInvoice }>(body); onChange(r.invoice); setDialog(null); }
    catch (e) { setError((e as Error).message); onChange(); }
    finally { setBusy(false); }
  };
  const download = async (format: 'pdf' | 'xml') => {
    if (!invoice) return;
    setBusy(true); setError('');
    try {
      const blob = await invoiceAction<Blob>({ action: 'file', invoice_id: invoice.id, format });
      const url = URL.createObjectURL(blob instanceof Blob ? blob : new Blob([blob as any]));
      const a = document.createElement('a');
      a.href = url; a.download = `factura-${invoiceLabel(invoice)}-${invoice.cfdi_uuid ?? invoice.id}.${format}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const active = invoice && ['issuing', 'valid'].includes(invoice.status);
  return <div className="invoice-cell">
    {!invoice || !active ? <>
      {invoice?.status === 'failed' && <span className="invoice-chip failed" title={invoice.error ?? ''}>No se timbró</span>}
      {invoice?.status === 'canceled' && <span className="invoice-chip canceled">Cancelada {invoiceLabel(invoice)}</span>}
      <button className="btn ghost" disabled={busy} onClick={() => setDialog('issue')}>{invoice ? 'Facturar de nuevo' : 'Facturar'}</button>
    </> : invoice.status === 'issuing' ? <>
      <span className="invoice-chip issuing" title={invoice.error ?? ''}>En proceso</span>
      <button className="btn ghost" disabled={busy} onClick={() => void run({ action: 'issue', payment_id: payment.id })}>Reintentar</button>
    </> : <>
      <span className={`invoice-chip ${invoice.cancellation_status === 'pending' || invoice.cancellation_status === 'verifying' ? 'issuing' : 'valid'}`}>
        {invoiceLabel(invoice)}{invoice.livemode === false ? ' · prueba' : ''}{invoice.cancellation_status === 'pending' || invoice.cancellation_status === 'verifying' ? ' · cancelación en espera' : ''}
      </span>
      <div className="invoice-actions">
        <button className="btn ghost" disabled={busy} onClick={() => void download('pdf')}>PDF</button>
        <button className="btn ghost" disabled={busy} onClick={() => void download('xml')}>XML</button>
        <button className="btn ghost" disabled={busy} onClick={() => void run({ action: 'email', invoice_id: invoice.id })}>{invoice.email_sent_at ? 'Reenviar' : 'Enviar'} correo</button>
        {invoice.cancellation_status === 'pending' || invoice.cancellation_status === 'verifying'
          ? <button className="btn ghost" disabled={busy} onClick={() => void run({ action: 'refresh', invoice_id: invoice.id })}>Consultar</button>
          : <button className="btn ghost danger" disabled={busy} onClick={() => setDialog('cancel')}>Cancelar</button>}
      </div>
    </>}
    {error && <small role="alert" className="invoice-error">{error}</small>}
    {dialog === 'issue' && <IssueDialog payment={payment} busy={busy} error={error} onClose={() => setDialog(null)} onIssue={form => void run({ action: 'issue', payment_id: payment.id, payment_form: form })} />}
    {dialog === 'cancel' && invoice && <CancelDialog invoice={invoice} busy={busy} error={error} onClose={() => setDialog(null)} onCancel={motive => void run({ action: 'cancel', invoice_id: invoice.id, motive })} />}
  </div>;
}

function useModal(onClose: () => void, busy: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return { ref, onCancel: (e: SyntheticEvent) => { if (busy) e.preventDefault(); else onClose(); } };
}

function IssueDialog({ payment, busy, error, onClose, onIssue }: { payment: any; busy: boolean; error: string; onClose: () => void; onIssue: (form: string) => void }) {
  const modal = useModal(onClose, busy);
  const [profile, setProfile] = useState<TaxProfile | null | undefined>(undefined);
  const fixedForm = payment.collection_method === 'cash' ? '01' : payment.collection_method === 'transfer' ? '03' : '';
  const [form, setForm] = useState(fixedForm || '03');
  useEffect(() => { void supabase.from('business_tax_profiles').select('*').eq('restaurant_id', payment.restaurant_id).maybeSingle().then(r => setProfile(r.data as TaxProfile | null)); }, [payment.restaurant_id]);
  const total = Number(payment.total_commission), subtotal = Math.round(total / 1.16 * 100) / 100, iva = Math.round((total - subtotal) * 100) / 100;
  return <dialog ref={modal.ref} className="commission-dialog" aria-labelledby="issue-title" onCancel={modal.onCancel}>
    <form onSubmit={e => { e.preventDefault(); onIssue(form); }}>
      <h3 id="issue-title">Facturar comisión · {payment.name}</h3>
      {profile === undefined ? <p>Cargando datos fiscales…</p> : !profile ? <p className="console-error">Este negocio no tiene datos fiscales. Captúralos en «Datos fiscales» (filtra por el negocio) y vuelve a intentar.</p> : <>
        <dl className="invoice-summary">
          <dt>Receptor</dt><dd><strong>{profile.legal_name}</strong><br />{profile.tax_id} · Régimen {profile.tax_system} · C.P. {profile.zip}</dd>
          <dt>Concepto</dt><dd>Comisión por uso de la plataforma · {payment.orders_count} pedidos del {payment.period_start} al {payment.period_end}</dd>
          <dt>Importe</dt><dd>{formatMoney(subtotal)} + IVA 16% {formatMoney(iva)} = <strong>{formatMoney(total)}</strong></dd>
          <dt>Método</dt><dd>PUE · pago en una sola exhibición (ya recibido)</dd>
          <dt>Correo</dt><dd>{profile.email ?? 'Sin correo: descarga el PDF y envíalo tú.'}</dd>
        </dl>
        <label className="console-field">Forma de pago
          <select value={form} onChange={e => setForm(e.target.value)} disabled={busy || !!fixedForm}>
            {PAYMENT_FORMS.map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}
          </select>
        </label>
        {fixedForm && <p className="console-note">Tomada del recibo ({fixedForm === '01' ? 'efectivo' : 'transferencia'}).</p>}
      </>}
      {error && <p role="alert" className="console-error">{error}</p>}
      <div className="console-toolbar">
        <button className="btn" disabled={busy || !profile}>{busy ? 'Timbrando…' : 'Timbrar factura'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cerrar</button>
      </div>
    </form>
  </dialog>;
}

function CancelDialog({ invoice, busy, error, onClose, onCancel }: { invoice: CommissionInvoice; busy: boolean; error: string; onClose: () => void; onCancel: (motive: string) => void }) {
  const modal = useModal(onClose, busy);
  const [motive, setMotive] = useState('02'), [sure, setSure] = useState(false);
  return <dialog ref={modal.ref} className="commission-dialog" aria-labelledby="cancel-title" onCancel={modal.onCancel}>
    <form onSubmit={e => { e.preventDefault(); onCancel(motive); }}>
      <h3 id="cancel-title">Cancelar factura {invoiceLabel(invoice)}</h3>
      <p>{invoice.customer?.legal_name} · {formatMoney(invoice.total)}</p>
      <label className="console-field">Motivo ante el SAT
        <select value={motive} onChange={e => setMotive(e.target.value)} disabled={busy}>
          <option value="02">02 · Comprobante emitido con errores sin relación</option>
          <option value="03">03 · No se llevó a cabo la operación</option>
        </select>
      </label>
      <p className="console-note">Si el negocio debe aceptarla, quedará «cancelación en espera». Después podrás facturar de nuevo el mismo recibo.</p>
      <label className="commission-checkbox"><input type="checkbox" checked={sure} onChange={e => setSure(e.target.checked)} disabled={busy} />Entiendo que la cancelación se envía al SAT y no se puede deshacer.</label>
      {error && <p role="alert" className="console-error">{error}</p>}
      <div className="console-toolbar">
        <button className="btn danger" disabled={busy || !sure}>{busy ? 'Cancelando…' : 'Cancelar factura'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Volver</button>
      </div>
    </form>
  </dialog>;
}

/** Receiver tax data for one business. */
export function TaxProfilePanel({ restaurantId }: { restaurantId: string }) {
  const empty = { legal_name: '', tax_id: '', tax_system: '601', zip: '', email: '' };
  const [draft, setDraft] = useState(empty), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    setDraft(empty); setSaved(false); setMsg(''); setError('');
    void supabase.from('business_tax_profiles').select('*').eq('restaurant_id', restaurantId).maybeSingle().then(r => {
      if (r.data) { const p = r.data as TaxProfile; setDraft({ legal_name: p.legal_name, tax_id: p.tax_id, tax_system: p.tax_system, zip: p.zip, email: p.email ?? '' }); setSaved(true); }
    });
  }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof empty) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setDraft(d => ({ ...d, [k]: e.target.value })); setMsg(''); };
  const save = async () => {
    setBusy(true); setError(''); setMsg('');
    const r = await supabase.rpc('admin_set_tax_profile', { p_restaurant: restaurantId, p_legal_name: draft.legal_name, p_tax_id: draft.tax_id, p_tax_system: draft.tax_system, p_zip: draft.zip, p_email: draft.email });
    setBusy(false);
    if (r.error) setError(rpcMessage(r.error));
    else { const p = r.data as TaxProfile; setDraft({ legal_name: p.legal_name, tax_id: p.tax_id, tax_system: p.tax_system, zip: p.zip, email: p.email ?? '' }); setSaved(true); setMsg('Datos fiscales guardados.'); }
  };
  return <section className="console-confirm">
    <h4>Datos fiscales del negocio {saved ? '' : '· pendientes'}</h4>
    <p>Tal como aparecen en su Constancia de Situación Fiscal. La razón social va sin «S.A. de C.V.» ni el régimen societario.</p>
    <form className="invoice-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label className="console-field">Razón social o nombre<input required minLength={3} maxLength={300} value={draft.legal_name} onChange={set('legal_name')} disabled={busy} /></label>
      <label className="console-field">RFC<input required minLength={12} maxLength={13} value={draft.tax_id} onChange={set('tax_id')} disabled={busy} autoCapitalize="characters" /></label>
      <label className="console-field">Régimen fiscal<select value={draft.tax_system} onChange={set('tax_system')} disabled={busy}>{TAX_SYSTEMS.map(([k, v]) => <option key={k} value={k}>{k} · {v}</option>)}</select></label>
      <label className="console-field">Código postal fiscal<input required inputMode="numeric" pattern="[0-9]{5}" maxLength={5} value={draft.zip} onChange={set('zip')} disabled={busy} /></label>
      <label className="console-field">Correo para enviar facturas<input type="email" maxLength={254} value={draft.email} onChange={set('email')} disabled={busy} placeholder="Opcional" /></label>
      <div className="console-toolbar"><button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar datos fiscales'}</button>{msg && <span className="console-note" role="status">{msg}</span>}</div>
    </form>
    {error && <p role="alert" className="console-error">{error}</p>}
  </section>;
}

/** Issuer settings shared by every commission invoice. */
export function InvoiceSettingsPanel() {
  const [draft, setDraft] = useState({ product_key: '', unit_key: 'E48', unit_name: 'Unidad de servicio', series: 'COM' }), [busy, setBusy] = useState(false), [msg, setMsg] = useState(''), [error, setError] = useState('');
  useEffect(() => { void supabase.from('commission_invoice_settings').select('*').eq('id', 1).maybeSingle().then(r => { if (r.data) setDraft({ product_key: r.data.product_key ?? '', unit_key: r.data.unit_key, unit_name: r.data.unit_name, series: r.data.series }); }); }, []);
  const set = (k: keyof typeof draft) => (e: ChangeEvent<HTMLInputElement>) => { setDraft(d => ({ ...d, [k]: e.target.value })); setMsg(''); };
  const save = async () => {
    setBusy(true); setError('');
    const r = await supabase.rpc('admin_set_invoice_settings', { p_product_key: draft.product_key, p_unit_key: draft.unit_key, p_unit_name: draft.unit_name, p_series: draft.series });
    setBusy(false);
    if (r.error) setError(String(r.error.message).includes('check constraint') ? 'Revisa: la clave SAT son 8 dígitos y la serie solo letras.' : 'No se pudo guardar.');
    else setMsg('Configuración guardada.');
  };
  return <details className="invoice-settings">
    <summary>Configuración de facturación (CFDI)</summary>
    <p className="console-note">Emisor: los datos fiscales y el sello (CSD) de PideYa se cargan en el panel de Facturapi. La clave SAT del servicio debe confirmarla tu contador (buscador oficial: pys.sat.gob.mx).</p>
    <form className="invoice-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <label className="console-field">Clave SAT del servicio<input required inputMode="numeric" pattern="[0-9]{8}" maxLength={8} value={draft.product_key} onChange={set('product_key')} disabled={busy} placeholder="8 dígitos" /></label>
      <label className="console-field">Clave de unidad<input required maxLength={3} value={draft.unit_key} onChange={set('unit_key')} disabled={busy} /></label>
      <label className="console-field">Nombre de la unidad<input required maxLength={20} value={draft.unit_name} onChange={set('unit_name')} disabled={busy} /></label>
      <label className="console-field">Serie<input required pattern="[A-Za-z]{1,10}" maxLength={10} value={draft.series} onChange={set('series')} disabled={busy} /></label>
      <div className="console-toolbar"><button className="btn ghost" disabled={busy}>{busy ? 'Guardando…' : 'Guardar configuración'}</button>{msg && <span className="console-note" role="status">{msg}</span>}</div>
    </form>
    {error && <p role="alert" className="console-error">{error}</p>}
  </details>;
}
