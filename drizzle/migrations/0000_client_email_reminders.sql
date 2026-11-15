CREATE TABLE public.business_reminder_settings (
  business_id uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  client_reminders_enabled boolean NOT NULL DEFAULT false,
  reminder_offsets_minutes int[] NOT NULL DEFAULT '{2880,1440,120}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.business_reminder_settings TO authenticated;
GRANT ALL ON public.business_reminder_settings TO service_role;
ALTER TABLE public.business_reminder_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view reminder settings" ON public.business_reminder_settings
  FOR SELECT TO authenticated USING (business_id IN (SELECT public.get_user_business_ids(auth.uid())));
CREATE POLICY "Owners/admins insert reminder settings" ON public.business_reminder_settings
  FOR INSERT TO authenticated WITH CHECK (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[]));
CREATE POLICY "Owners/admins update reminder settings" ON public.business_reminder_settings
  FOR UPDATE TO authenticated USING (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[]))
  WITH CHECK (public.has_business_role(auth.uid(), business_id, ARRAY['owner','admin']::public.app_role[]));
CREATE TRIGGER trg_business_reminder_settings_updated BEFORE UPDATE ON public.business_reminder_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS reminder_email_consent boolean NOT NULL DEFAULT false;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS reminder_consent_at timestamptz;

CREATE TABLE public.booking_reminders_sent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  business_id uuid NOT NULL,
  channel text NOT NULL DEFAULT 'email',
  offset_minutes int NOT NULL,
  start_time_at_send timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'sent',
  error text,
  sent_at timestamptz DEFAULT now(),
  UNIQUE (booking_id, channel, offset_minutes, start_time_at_send)
);
GRANT SELECT ON public.booking_reminders_sent TO authenticated;
GRANT ALL ON public.booking_reminders_sent TO service_role;
ALTER TABLE public.booking_reminders_sent ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members can view sent reminders" ON public.booking_reminders_sent
  FOR SELECT TO authenticated USING (business_id IN (SELECT public.get_user_business_ids(auth.uid())));