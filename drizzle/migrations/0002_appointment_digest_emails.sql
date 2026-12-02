CREATE TABLE public.business_digest_settings (
 business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
 weekly_enabled boolean NOT NULL DEFAULT false,
 nightly_enabled boolean NOT NULL DEFAULT false,
 recipient_emails text[] NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.business_digest_settings TO authenticated;
GRANT ALL ON public.business_digest_settings TO service_role;
ALTER TABLE public.business_digest_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view digest settings" ON public.business_digest_settings FOR SELECT TO authenticated USING (business_id IN (SELECT public.get_user_business_ids(auth.uid())));
CREATE POLICY "Owners/admins insert digest settings" ON public.business_digest_settings FOR INSERT TO authenticated WITH CHECK (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[]));
CREATE POLICY "Owners/admins update digest settings" ON public.business_digest_settings FOR UPDATE TO authenticated USING (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[])) WITH CHECK (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[]));
CREATE TRIGGER trg_business_digest_settings_updated BEFORE UPDATE ON public.business_digest_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TABLE public.digest_sends (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('weekly','nightly')),
 period_key text NOT NULL,
 status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','failed')),
 attempts int NOT NULL DEFAULT 1,
 recipients text[],
 appointment_count int,
 brevo_message_id text,
 error text,
 sent_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (business_id, kind, period_key)
);
GRANT SELECT ON public.digest_sends TO authenticated;
GRANT ALL ON public.digest_sends TO service_role;
ALTER TABLE public.digest_sends ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view digest sends" ON public.digest_sends FOR SELECT TO authenticated USING (business_id IN (SELECT public.get_user_business_ids(auth.uid())));
INSERT INTO public.business_digest_settings (business_id,weekly_enabled,nightly_enabled,recipient_emails)
 SELECT id,true,true,'{leighecuyer@gmail.com}'::text[] FROM public.businesses WHERE id = '466068cc-d891-4c44-93c1-097042f328d3' ON CONFLICT DO NOTHING;