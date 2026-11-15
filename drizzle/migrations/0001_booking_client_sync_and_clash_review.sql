CREATE OR REPLACE FUNCTION public.booking_sync_client_on_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_customer public.customers;
  v_email text := nullif(btrim(NEW.customer_email), '');
  v_phone text := nullif(btrim(NEW.customer_phone), '');
  v_digits text;
  v_name text := nullif(btrim(NEW.customer_name), '');
  v_count integer;
BEGIN
  IF NEW.customer_id IS NULL AND v_name IS NOT NULL THEN
    BEGIN
      PERFORM pg_advisory_xact_lock(hashtextextended(NEW.business_id::text, 0));
      IF v_email IS NOT NULL THEN
        SELECT * INTO v_customer FROM public.customers
        WHERE business_id = NEW.business_id AND lower(btrim(email)) = lower(v_email)
        ORDER BY created_at, id LIMIT 1;
      END IF;
      IF v_customer.id IS NULL AND v_phone IS NOT NULL THEN
        v_digits := regexp_replace(v_phone, '[^0-9]', '', 'g');
        IF v_digits LIKE '44%' THEN v_digits := '0' || substr(v_digits, 3); END IF;
        IF v_digits <> '' THEN
          SELECT * INTO v_customer FROM public.customers
          WHERE business_id = NEW.business_id AND
            regexp_replace(regexp_replace(phone, '[^0-9]', '', 'g'), '^44', '0') = v_digits
          ORDER BY created_at, id LIMIT 1;
        END IF;
      END IF;
      IF v_customer.id IS NULL AND v_email IS NULL AND v_phone IS NULL THEN
        SELECT count(*) INTO v_count FROM public.customers
        WHERE business_id = NEW.business_id AND lower(btrim(name)) = lower(v_name);
        IF v_count = 1 THEN
          SELECT * INTO v_customer FROM public.customers
          WHERE business_id = NEW.business_id AND lower(btrim(name)) = lower(v_name);
        END IF;
      END IF;
      IF v_customer.id IS NULL THEN
        INSERT INTO public.customers (business_id, name, email, phone)
        VALUES (NEW.business_id, v_name, v_email, v_phone) RETURNING * INTO v_customer;
      ELSE
        UPDATE public.customers SET
          email = CASE WHEN nullif(btrim(email), '') IS NULL THEN v_email ELSE email END,
          phone = CASE WHEN nullif(btrim(phone), '') IS NULL THEN v_phone ELSE phone END
        WHERE id = v_customer.id AND business_id = NEW.business_id
          AND ((nullif(btrim(email), '') IS NULL AND v_email IS NOT NULL)
            OR (nullif(btrim(phone), '') IS NULL AND v_phone IS NOT NULL));
      END IF;
      NEW.customer_id := v_customer.id;
      IF v_email IS NULL THEN NEW.customer_email := v_customer.email; END IF;
      IF v_phone IS NULL THEN NEW.customer_phone := v_customer.phone; END IF;
    EXCEPTION WHEN OTHERS THEN
      NEW.customer_id := NULL;
    END;
  END IF;
  IF NEW.reminder_email_consent IS TRUE AND NEW.customer_id IS NOT NULL THEN
    BEGIN
      INSERT INTO public.customer_contact_preferences
        (customer_id, business_id, email, transactional_email_enabled, consent_source, consent_timestamp)
      SELECT NEW.customer_id, NEW.business_id, NEW.customer_email, true,
        CASE WHEN auth.uid() IS NULL THEN 'public_booking' ELSE 'staff_booking' END, now()
      WHERE EXISTS (SELECT 1 FROM public.customers WHERE id = NEW.customer_id AND business_id = NEW.business_id)
      ON CONFLICT (customer_id, business_id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.booking_sync_client_on_insert() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_sync_client_on_insert() TO service_role;
CREATE TRIGGER booking_sync_client_before_insert BEFORE INSERT ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.booking_sync_client_on_insert();

CREATE OR REPLACE FUNCTION public.review_booking_clashes(p_business_id uuid, p_staff_id uuid, p_start_time timestamptz, p_end_time timestamptz, p_exclude_booking_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_warnings jsonb := '[]'::jsonb;
  v_staff public.staff;
  v_timezone text;
  v_day date;
  v_hours jsonb;
  v_start timestamp;
  v_end timestamp;
BEGIN
  IF auth.uid() IS NULL OR NOT (
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND business_id = p_business_id)
    OR EXISTS (SELECT 1 FROM public.resellers r JOIN public.reseller_clients rc ON rc.reseller_id = r.id WHERE r.user_id = auth.uid() AND r.is_active = true AND rc.business_id = p_business_id)
  ) THEN RAISE EXCEPTION 'access_denied'; END IF;
  IF p_end_time <= p_start_time THEN RAISE EXCEPTION 'invalid_time_range'; END IF;
  IF p_staff_id IS NULL THEN RETURN '[]'::jsonb; END IF;
  SELECT * INTO v_staff FROM public.staff WHERE id = p_staff_id AND business_id = p_business_id;
  IF v_staff.id IS NULL THEN RAISE EXCEPTION 'staff_not_in_business'; END IF;
  SELECT timezone INTO v_timezone FROM public.businesses WHERE id = p_business_id;
  v_start := p_start_time AT TIME ZONE COALESCE(v_timezone, 'Europe/London');
  v_end := p_end_time AT TIME ZONE COALESCE(v_timezone, 'Europe/London');
  SELECT COALESCE(jsonb_agg(jsonb_build_object('kind', 'booking', 'message', 'Overlapping appointment: ' || to_char(start_time AT TIME ZONE COALESCE(v_timezone, 'Europe/London'), 'DD Mon HH24:MI') || '–' || to_char(end_time AT TIME ZONE COALESCE(v_timezone, 'Europe/London'), 'HH24:MI')) ORDER BY start_time), '[]'::jsonb)
  INTO v_warnings FROM public.bookings
  WHERE business_id = p_business_id AND staff_id = p_staff_id AND status <> 'cancelled'
    AND (p_exclude_booking_id IS NULL OR id <> p_exclude_booking_id)
    AND start_time < p_end_time AND end_time > p_start_time;
  SELECT v_warnings || COALESCE(jsonb_agg(jsonb_build_object('kind', 'leave', 'message', 'Staff leave: ' || start_date::text || ' to ' || end_date::text)), '[]'::jsonb)
  INTO v_warnings FROM public.staff_leave
  WHERE business_id = p_business_id AND staff_id = p_staff_id
    AND start_date <= v_end::date AND end_date >= v_start::date;
  FOR v_day IN SELECT generate_series(v_start::date, v_end::date, interval '1 day')::date LOOP
    v_hours := v_staff.working_hours -> lower(to_char(v_day, 'FMDay'));
    IF v_hours IS NULL OR COALESCE((v_hours->>'enabled')::boolean, true) = false
       OR greatest(v_start, v_day::timestamp) < v_day + (v_hours->>'start')::time
       OR least(v_end, (v_day + 1)::timestamp) > v_day + (v_hours->>'end')::time THEN
      v_warnings := v_warnings || jsonb_build_array(jsonb_build_object('kind', 'hours', 'message', 'Outside staff working hours on ' || to_char(v_day, 'DD Mon') || COALESCE(' (' || (v_hours->>'start') || '–' || (v_hours->>'end') || ')', '')));
    END IF;
  END LOOP;
  RETURN v_warnings;
END;
$$;
REVOKE ALL ON FUNCTION public.review_booking_clashes(uuid, uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_booking_clashes(uuid, uuid, timestamptz, timestamptz, uuid) TO authenticated, service_role;