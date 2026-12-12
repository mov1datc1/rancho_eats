// Commission CFDI through Facturapi (https://docs.facturapi.io/api/).
// Admin-only. The Facturapi secret key lives in the FACTURAPI_KEY function secret and never reaches the browser.
// Actions: issue · file (pdf|xml) · email · cancel · refresh.
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const origins = new Set(['https://www.pide-ya.app', 'https://pide-ya.app', 'http://localhost:5173', 'http://127.0.0.1:5173']);
const FACTURAPI = 'https://www.facturapi.io/v2';
const PAYMENT_FORMS = new Set(['01', '02', '03', '04', '28']);
const CANCEL_MOTIVES = new Set(['02', '03']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cors: Record<string, string> = {};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});
const fail = (code: string, message: string, status = 400) => json({ error: code, message }, status);
const round2 = (n: number) => Math.round(n * 100) / 100;

type FacturapiResult = { ok: boolean; status: number; body: any };
async function facturapi(path: string, init: RequestInit = {}): Promise<FacturapiResult> {
  const key = Deno.env.get('FACTURAPI_KEY');
  if (!key) return { ok: false, status: 503, body: { code: 'facturapi_not_configured', message: 'Falta configurar la llave de Facturapi.' } };
  const res = await fetch(`${FACTURAPI}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Accept-Language': 'es', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(25_000),
  });
  const type = res.headers.get('content-type') ?? '';
  const body = type.includes('application/json') ? await res.json().catch(() => ({})) : await res.arrayBuffer();
  return { ok: res.ok, status: res.status, body };
}
const facturapiMessage = (r: FacturapiResult) =>
  [r.body?.message, ...(Array.isArray(r.body?.errors) ? r.body.errors.map((e: any) => e?.message) : [])]
    .filter(Boolean).slice(0, 3).join(' · ') || `Facturapi respondió ${r.status}.`;
const invoiceStatus = (s: string | undefined) => s === 'valid' ? 'valid' : s === 'canceled' ? 'canceled' : 'issuing';

serve(async (req) => {
  const origin = req.headers.get('origin') || '';
  cors = {
    'Access-Control-Allow-Origin': origins.has(origin) ? origin : 'https://www.pide-ya.app',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('method_not_allowed', 'Usa POST.', 405);

  try {
    const auth = req.headers.get('Authorization');
    if (!auth) return fail('unauthorized', 'Inicia sesión.', 401);
    const url = Deno.env.get('SUPABASE_URL')!;
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: who } = await user.auth.getUser();
    if (!who?.user) return fail('unauthorized', 'Inicia sesión.', 401);
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: admin } = await db.from('admin_profiles').select('id').eq('id', who.user.id).maybeSingle();
    if (!admin) return fail('forbidden', 'Solo la administración de PideYa puede facturar.', 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? '');

    if (action === 'issue') {
      if (!Deno.env.get('FACTURAPI_KEY')) return fail('facturapi_not_configured', 'Falta configurar la llave de Facturapi en Supabase.', 503);
      const paymentId = String(body.payment_id ?? '');
      if (!UUID.test(paymentId)) return fail('invalid_request', 'Recibo no válido.');
      const { data: pay } = await db.from('commission_payments')
        .select('id,restaurant_id,total_commission,period_start,period_end,orders_count,collection_method,receipt_number,business_name')
        .eq('id', paymentId).maybeSingle();
      if (!pay) return fail('not_found', 'No existe ese recibo.', 404);
      const total = round2(Number(pay.total_commission));
      if (!(total > 0)) return fail('invalid_amount', 'El recibo no tiene importe para facturar.');
      const [{ data: profile }, { data: settings }] = await Promise.all([
        db.from('business_tax_profiles').select('*').eq('restaurant_id', pay.restaurant_id).maybeSingle(),
        db.from('commission_invoice_settings').select('*').eq('id', 1).maybeSingle(),
      ]);
      if (!profile) return fail('tax_profile_missing', 'Captura primero los datos fiscales del negocio.');
      if (!settings?.product_key) return fail('settings_missing', 'Configura la clave SAT del servicio antes de facturar.');
      // Money already received: cash → 01, transfer → 03; anything else must be chosen by the admin.
      const paymentForm = pay.collection_method === 'cash' ? '01' : pay.collection_method === 'transfer' ? '03' : String(body.payment_form ?? '');
      if (!PAYMENT_FORMS.has(paymentForm)) return fail('payment_form_required', 'Elige la forma de pago del recibo.');

      const subtotal = round2(total / 1.16), iva = round2(total - subtotal);
      const customer = { legal_name: profile.legal_name, tax_id: profile.tax_id, tax_system: profile.tax_system, address: { zip: profile.zip }, ...(profile.email ? { email: profile.email } : {}) };
      const folio = `PY-COM-${String(pay.receipt_number ?? '').padStart(8, '0')}`;

      // A retry after a lost response reuses the same row, so Facturapi sees the same idempotency key.
      let { data: row } = await db.from('commission_invoices').select('*').eq('payment_id', paymentId).in('status', ['issuing', 'valid']).maybeSingle();
      if (row?.status === 'valid') return json({ invoice: row });
      if (row?.facturapi_id) {
        // Created but not yet stamped: ask for its state instead of creating it again.
        const current = await facturapi(`/invoices/${row.facturapi_id}`);
        if (!current.ok) return fail('facturapi_error', facturapiMessage(current), 502);
        const { data: saved } = await db.from('commission_invoices').update({
          status: invoiceStatus(current.body?.status), cfdi_uuid: current.body?.uuid ?? null, folio_number: current.body?.folio_number ?? null,
          updated_at: new Date().toISOString(),
        }).eq('id', row.id).select('*').single();
        return json({ invoice: saved });
      }
      if (!row) {
        const inserted = await db.from('commission_invoices').insert({
          payment_id: paymentId, restaurant_id: pay.restaurant_id, total, subtotal, iva, payment_form: paymentForm,
          customer, product_key: settings.product_key, series: settings.series, created_by: who.user.id,
        }).select('*').single();
        if (inserted.error) {
          if (inserted.error.code === '23505') return fail('already_issuing', 'Este recibo ya se está facturando. Actualiza en unos segundos.', 409);
          throw inserted.error;
        }
        row = inserted.data;
      }

      const created = await facturapi('/invoices', {
        method: 'POST',
        body: JSON.stringify({
          customer,
          items: [{
            quantity: 1,
            product: {
              description: `Comisión por uso de la plataforma PideYa. Recibo ${folio}: ${pay.orders_count} pedidos entregados del ${pay.period_start} al ${pay.period_end}.`,
              product_key: settings.product_key, unit_key: settings.unit_key, unit_name: settings.unit_name,
              price: total, tax_included: true, taxes: [{ type: 'IVA', rate: 0.16 }],
            },
          }],
          payment_form: row.payment_form, payment_method: 'PUE', use: settings.cfdi_use,
          series: settings.series, external_id: row.id, idempotency_key: row.id,
        }),
      });
      if (!created.ok) {
        const message = facturapiMessage(created);
        if (created.status === 409 || created.status >= 500) {
          // It may exist in Facturapi already: keep the row (and its key) so a retry cannot double-invoice.
          await db.from('commission_invoices').update({ error: message, updated_at: new Date().toISOString() }).eq('id', row.id);
          return fail(created.body?.code ?? 'facturapi_error', `${message} Revisa en Facturapi (referencia ${row.id}) antes de reintentar.`, 502);
        }
        await db.from('commission_invoices').update({ status: 'failed', error: message, updated_at: new Date().toISOString() }).eq('id', row.id);
        return fail(created.body?.code ?? 'facturapi_error', message, created.status === 503 ? 503 : 400);
      }
      const inv = created.body;
      let { data: saved } = await db.from('commission_invoices').update({
        status: invoiceStatus(inv.status), livemode: !!inv.livemode, facturapi_id: inv.id, cfdi_uuid: inv.uuid ?? null,
        series: inv.series ?? settings.series, folio_number: inv.folio_number ?? null, total: round2(Number(inv.total ?? total)),
        error: null, updated_at: new Date().toISOString(),
      }).eq('id', row.id).select('*').single();
      if (saved?.status === 'valid' && profile.email) {
        const sent = await facturapi(`/invoices/${inv.id}/email`, { method: 'POST', body: JSON.stringify({ email: profile.email }) }).catch(() => null);
        if (sent?.ok) ({ data: saved } = await db.from('commission_invoices').update({ email_sent_at: new Date().toISOString() }).eq('id', row.id).select('*').single());
      }
      return json({ invoice: saved });
    }

    // Every other action works on an existing invoice.
    const invoiceId = String(body.invoice_id ?? '');
    if (!UUID.test(invoiceId)) return fail('invalid_request', 'Factura no válida.');
    const { data: row } = await db.from('commission_invoices').select('*').eq('id', invoiceId).maybeSingle();
    if (!row?.facturapi_id) return fail('not_found', 'La factura no existe o no se timbró.', 404);

    if (action === 'file') {
      const format = body.format === 'xml' ? 'xml' : 'pdf';
      const file = await facturapi(`/invoices/${row.facturapi_id}/${format}`);
      if (!file.ok) return fail('facturapi_error', facturapiMessage(file), 502);
      return new Response(file.body as ArrayBuffer, { headers: { ...cors, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
    }

    if (action === 'email') {
      const { data: profile } = await db.from('business_tax_profiles').select('email').eq('restaurant_id', row.restaurant_id).maybeSingle();
      const email = String(body.email ?? profile?.email ?? '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('email_missing', 'El negocio no tiene correo de facturación.');
      const sent = await facturapi(`/invoices/${row.facturapi_id}/email`, { method: 'POST', body: JSON.stringify({ email }) });
      if (!sent.ok) return fail('facturapi_error', facturapiMessage(sent), 502);
      const { data: saved } = await db.from('commission_invoices').update({ email_sent_at: new Date().toISOString() }).eq('id', row.id).select('*').single();
      return json({ invoice: saved });
    }

    if (action === 'cancel') {
      const motive = String(body.motive ?? '');
      if (!CANCEL_MOTIVES.has(motive)) return fail('invalid_motive', 'Elige el motivo de cancelación.');
      if (row.status !== 'valid') return fail('not_cancelable', 'Solo se cancela una factura vigente.', 409);
      const res = await facturapi(`/invoices/${row.facturapi_id}?motive=${motive}`, { method: 'DELETE' });
      if (!res.ok) return fail('facturapi_error', facturapiMessage(res), 502);
      const { data: saved } = await db.from('commission_invoices').update({
        status: invoiceStatus(res.body?.status), cancellation_status: res.body?.cancellation_status ?? null,
        cancel_motive: motive, updated_at: new Date().toISOString(),
      }).eq('id', row.id).select('*').single();
      return json({ invoice: saved });
    }

    if (action === 'refresh') {
      const res = await facturapi(`/invoices/${row.facturapi_id}`);
      if (!res.ok) return fail('facturapi_error', facturapiMessage(res), 502);
      const { data: saved } = await db.from('commission_invoices').update({
        status: invoiceStatus(res.body?.status), cfdi_uuid: res.body?.uuid ?? row.cfdi_uuid, folio_number: res.body?.folio_number ?? row.folio_number,
        cancellation_status: res.body?.cancellation_status ?? row.cancellation_status, updated_at: new Date().toISOString(),
      }).eq('id', row.id).select('*').single();
      return json({ invoice: saved });
    }

    return fail('unknown_action', 'Acción no reconocida.');
  } catch (err) {
    console.error('commission-invoices', err instanceof Error ? err.message : err);
    return fail('server_error', 'No se pudo completar. Reintenta en un momento.', 500);
  }
});
