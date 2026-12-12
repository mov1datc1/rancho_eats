-- 073: CFDI (Facturapi) for platform commissions.
-- PideYa invoices each business only for its commission, never for the food or the delivery.
-- One invoice per commission receipt (commission_payments). The amount is the receipt total
-- with IVA included (e.g. $30 → $25.86 + $4.14 IVA). Only the edge function
-- commission-invoices (service role) writes invoices; admins edit tax data via RPCs.
BEGIN;
SET LOCAL lock_timeout = '15s';

-- Receiver (the business) tax data, as printed on its Constancia de Situación Fiscal.
CREATE TABLE public.business_tax_profiles(
  restaurant_id uuid PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  legal_name text NOT NULL CHECK (length(legal_name) BETWEEN 3 AND 300),
  tax_id text NOT NULL CHECK (tax_id ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  tax_system text NOT NULL CHECK (tax_system IN ('601','603','605','606','607','608','610','611','612','614','615','616','620','621','622','623','624','625','626')),
  zip text NOT NULL CHECK (zip ~ '^[0-9]{5}$'),
  email text CHECK (email IS NULL OR (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);
ALTER TABLE public.business_tax_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY business_tax_profile_read ON public.business_tax_profiles FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.admin_profiles WHERE id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.restaurants WHERE id = restaurant_id AND owner_id = auth.uid()));
REVOKE ALL ON public.business_tax_profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.business_tax_profiles FROM authenticated;
GRANT SELECT ON public.business_tax_profiles TO authenticated;

-- Issuer-side CFDI settings. The SAT product key must be confirmed by the accountant, so it has no default.
CREATE TABLE public.commission_invoice_settings(
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  product_key text CHECK (product_key IS NULL OR product_key ~ '^[0-9]{8}$'),
  unit_key text NOT NULL DEFAULT 'E48' CHECK (unit_key ~ '^[A-Z0-9]{2,3}$'),
  unit_name text NOT NULL DEFAULT 'Unidad de servicio' CHECK (length(unit_name) BETWEEN 1 AND 20),
  series text NOT NULL DEFAULT 'COM' CHECK (series ~ '^[A-Z]{1,10}$'),
  cfdi_use text NOT NULL DEFAULT 'G03' CHECK (cfdi_use ~ '^[A-Z][0-9]{2}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id)
);
INSERT INTO public.commission_invoice_settings(id) VALUES (1) ON CONFLICT DO NOTHING;
ALTER TABLE public.commission_invoice_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY commission_invoice_settings_read ON public.commission_invoice_settings FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.admin_profiles WHERE id = auth.uid()));
REVOKE ALL ON public.commission_invoice_settings FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.commission_invoice_settings FROM authenticated;
GRANT SELECT ON public.commission_invoice_settings TO authenticated;

-- One row per issuing attempt. While an invoice is issuing or valid (including a pending
-- cancellation) the receipt cannot be invoiced again.
CREATE TABLE public.commission_invoices(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES public.commission_payments(id),
  restaurant_id uuid NOT NULL REFERENCES public.restaurants(id),
  status text NOT NULL DEFAULT 'issuing' CHECK (status IN ('issuing','valid','failed','canceled')),
  livemode boolean,
  facturapi_id text UNIQUE,
  cfdi_uuid text,
  series text,
  folio_number integer,
  total numeric(12,2) NOT NULL CHECK (total > 0),
  subtotal numeric(12,2) NOT NULL,
  iva numeric(12,2) NOT NULL,
  payment_form text NOT NULL CHECK (payment_form IN ('01','02','03','04','28')),
  customer jsonb NOT NULL,
  product_key text NOT NULL,
  cancellation_status text,
  cancel_motive text CHECK (cancel_motive IS NULL OR cancel_motive IN ('02','03')),
  email_sent_at timestamptz,
  error text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX commission_invoice_active ON public.commission_invoices(payment_id) WHERE status IN ('issuing','valid');
CREATE INDEX commission_invoice_payment ON public.commission_invoices(payment_id, created_at DESC);
CREATE INDEX commission_invoice_restaurant ON public.commission_invoices(restaurant_id, created_at DESC);
ALTER TABLE public.commission_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY commission_invoice_read ON public.commission_invoices FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.admin_profiles WHERE id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.restaurants WHERE id = restaurant_id AND owner_id = auth.uid()));
REVOKE ALL ON public.commission_invoices FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.commission_invoices FROM authenticated;
GRANT SELECT ON public.commission_invoices TO authenticated;

CREATE FUNCTION public.admin_set_tax_profile(p_restaurant uuid, p_legal_name text, p_tax_id text, p_tax_system text, p_zip text, p_email text)
RETURNS public.business_tax_profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE result business_tax_profiles; v_tax_id text := upper(regexp_replace(coalesce(p_tax_id,''), '[[:space:]-]', '', 'g'));
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_profiles WHERE id = auth.uid()) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  IF NOT EXISTS (SELECT 1 FROM restaurants WHERE id = p_restaurant) THEN RAISE EXCEPTION 'business_not_found'; END IF;
  -- RFC of a company (12) or person (13); the tax regime must match that kind.
  IF v_tax_id !~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$' THEN RAISE EXCEPTION 'invalid_tax_id'; END IF;
  IF length(v_tax_id) = 12 AND p_tax_system NOT IN ('601','603','620','622','623','624','626') THEN RAISE EXCEPTION 'tax_system_mismatch'; END IF;
  IF length(v_tax_id) = 13 AND p_tax_system NOT IN ('605','606','607','608','610','611','612','614','615','616','621','625','626') THEN RAISE EXCEPTION 'tax_system_mismatch'; END IF;
  INSERT INTO business_tax_profiles(restaurant_id, legal_name, tax_id, tax_system, zip, email, updated_by)
  VALUES (p_restaurant, upper(regexp_replace(trim(coalesce(p_legal_name,'')), '[[:space:]]+', ' ', 'g')), v_tax_id, p_tax_system, trim(coalesce(p_zip,'')),
          nullif(lower(trim(coalesce(p_email,''))), ''), auth.uid())
  ON CONFLICT (restaurant_id) DO UPDATE SET legal_name = excluded.legal_name, tax_id = excluded.tax_id, tax_system = excluded.tax_system,
    zip = excluded.zip, email = excluded.email, updated_at = now(), updated_by = auth.uid()
  RETURNING * INTO result;
  RETURN result;
END $$;

CREATE FUNCTION public.admin_set_invoice_settings(p_product_key text, p_unit_key text, p_unit_name text, p_series text)
RETURNS public.commission_invoice_settings LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE result commission_invoice_settings;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_profiles WHERE id = auth.uid()) THEN RAISE EXCEPTION 'not_authorized'; END IF;
  UPDATE commission_invoice_settings SET product_key = nullif(trim(coalesce(p_product_key,'')), ''),
    unit_key = upper(trim(coalesce(nullif(p_unit_key,''), 'E48'))), unit_name = trim(coalesce(nullif(p_unit_name,''), 'Unidad de servicio')),
    series = upper(trim(coalesce(nullif(p_series,''), 'COM'))), updated_at = now(), updated_by = auth.uid()
  WHERE id = 1 RETURNING * INTO result;
  RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.admin_set_tax_profile(uuid,text,text,text,text,text), public.admin_set_invoice_settings(text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_tax_profile(uuid,text,text,text,text,text), public.admin_set_invoice_settings(text,text,text,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
