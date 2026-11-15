import { createClient } from "npm:@supabase/supabase-js@2";
import { sendTemplateEmail } from "../_shared/transactional-email-templates/send-email.ts";
import { recordSend } from "../_shared/transactional-email-templates/log-send.ts";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const WINDOW_MS = 30 * 60 * 1000;
const SMS_OFFSET = 1440;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONSENT_SOURCES = ["staff_booking", "public_booking"];

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

function fmt(iso: string, tz: string) {
  const d = new Date(iso);
  const safeTz = (() => {
    try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return tz; } catch { return "Europe/London"; }
  })();
  const date = d.toLocaleDateString("en-GB", { timeZone: safeTz, weekday: "long", day: "numeric", month: "long" });
  const time = d.toLocaleTimeString("en-GB", { timeZone: safeTz, hour: "numeric", minute: "2-digit", hour12: true }).replace(" ", "");
  return { date, time };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ---- Auth ----
  const provided = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const cronSecret = Deno.env.get("CRON_SECRET");
  let authorized = !!provided && (
    (!!serviceKey && provided === serviceKey) ||
    (!!cronSecret && provided === cronSecret)
  );
  if (!authorized && provided && Deno.env.get("LOVABLE_CRON_SECRET")) {
    authorized = authenticateCronRequest(req) === null; // managed scheduler secret
  }
  if (!authorized && provided) {
    const { data } = await admin.rpc("verify_reminders_cron_secret" as never, { token: provided } as never);
    authorized = data === true;
  }
  if (!authorized) return json(401, { error: "Unauthorized" });

  let dryRun = false;
  let onlyBusiness: string | null = null;
  try {
    const body = await req.json();
    dryRun = body?.dry_run === true;
    if (typeof body?.business_id === "string") onlyBusiness = body.business_id;
  } catch { /* no body */ }

  const summary = { businesses: 0, checked: 0, sent: 0, skipped_no_consent: 0, skipped_no_email: 0, already_sent: 0, failed: 0 };
  const wouldSend: unknown[] = [];

  let settingsQ = admin.from("business_reminder_settings")
    .select("business_id, reminder_offsets_minutes").eq("client_reminders_enabled", true);
  if (onlyBusiness) settingsQ = settingsQ.eq("business_id", onlyBusiness);
  const { data: settingsRows, error: settingsErr } = await settingsQ;
  if (settingsErr) return json(500, { error: settingsErr.message });

  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  for (const s of settingsRows ?? []) {
    summary.businesses++;
    const businessId = s.business_id as string;
    const offsets = [...new Set(((s.reminder_offsets_minutes as number[]) ?? []).filter((o) => o > 0))];
    if (!offsets.length) continue;

    const { data: biz } = await admin.from("businesses")
      .select("name, phone, address, timezone").eq("id", businessId).maybeSingle();
    const tz = biz?.timezone || "Europe/London";

    const { data: sms } = await admin.from("business_sms_settings")
      .select("sms_enabled, reminder_enabled").eq("business_id", businessId).maybeSingle();
    const smsOn = !!sms?.sms_enabled && sms?.reminder_enabled !== false;

    for (const offset of offsets) {
      // now ∈ [start - offset, start - offset + 30min]  ⇔  start ∈ [now + offset - 30min, now + offset]
      const from = new Date(now + offset * 60000 - WINDOW_MS).toISOString();
      const to = new Date(now + offset * 60000).toISOString();
      const { data: bookings, error } = await admin.from("bookings")
        .select("id, customer_id, customer_name, customer_email, customer_phone, start_time, service_id, staff_id, reminder_email_consent")
        .eq("business_id", businessId)
        .in("status", ["pending", "confirmed"])
        .gt("start_time", nowIso)
        .gte("start_time", from)
        .lte("start_time", to);
      if (error) { console.error("bookings query failed", error.message); continue; }

      for (const b of bookings ?? []) {
        summary.checked++;
        let serviceName = "Appointment";
        if (b.service_id) {
          const { data: svc } = await admin.from("services").select("name").eq("id", b.service_id).maybeSingle();
          if (svc?.name) serviceName = svc.name;
        }
        let staffName = "";
        if (b.staff_id) {
          const { data: st } = await admin.from("staff").select("name").eq("id", b.staff_id).maybeSingle();
          if (st?.name) staffName = st.name;
        }
        const { date, time } = fmt(b.start_time, tz);

        // ---- SMS (existing behaviour, 24h only) ----
        if (offset === SMS_OFFSET && smsOn && b.customer_phone && !dryRun) {
          const { data: claim } = await admin.from("booking_reminders_sent")
            .upsert({ booking_id: b.id, business_id: businessId, channel: "sms", offset_minutes: offset, start_time_at_send: b.start_time },
              { onConflict: "booking_id,channel,offset_minutes,start_time_at_send", ignoreDuplicates: true })
            .select("id");
          if (claim?.length) {
            try {
              const r = await fetch(`${supabaseUrl}/functions/v1/send-sms`, {
                method: "POST",
                headers: { Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
                body: JSON.stringify({
                  businessId, bookingId: b.id, eventType: "reminder", to: b.customer_phone,
                  tokens: { customer_name: b.customer_name, service_name: serviceName, business_name: biz?.name ?? "", start_time: `${date} ${time}` },
                }),
              });
              if (!r.ok) throw new Error(`send-sms ${r.status}: ${(await r.text()).slice(0, 300)}`);
            } catch (e) {
              await admin.from("booking_reminders_sent").update({ status: "failed", error: String(e).slice(0, 1000) }).eq("id", claim[0].id);
            }
          }
        }

        // ---- Email ----
        const email = (b.customer_email ?? "").trim();
        if (!email || !EMAIL_RE.test(email)) { summary.skipped_no_email++; continue; }

        let consent = b.reminder_email_consent === true;
        if (!consent && b.customer_id) {
          const { data: pref } = await admin.from("customer_contact_preferences")
            .select("transactional_email_enabled, consent_source")
            .eq("customer_id", b.customer_id).eq("business_id", businessId).maybeSingle();
          consent = !!pref?.transactional_email_enabled && CONSENT_SOURCES.includes(pref?.consent_source ?? "");
        }
        if (!consent) { summary.skipped_no_consent++; continue; }

        const { data: supp } = await admin.from("suppressed_emails").select("id").ilike("email", email).limit(1);
        if (supp?.length) { summary.skipped_no_consent++; continue; }

        const templateData = {
          customerName: b.customer_name || "there",
          businessName: biz?.name ?? "",
          serviceName, staffName, date, time,
          address: biz?.address ?? "", phone: biz?.phone ?? "",
        };

        if (dryRun) {
          const { data: existing } = await admin.from("booking_reminders_sent").select("id")
            .eq("booking_id", b.id).eq("channel", "email").eq("offset_minutes", offset).eq("start_time_at_send", b.start_time).limit(1);
          if (existing?.length) { summary.already_sent++; continue; }
          wouldSend.push({ booking_id: b.id, business_id: businessId, offset_minutes: offset, to: email, ...templateData });
          summary.sent++;
          continue;
        }

        const { data: claim, error: claimErr } = await admin.from("booking_reminders_sent")
          .upsert({ booking_id: b.id, business_id: businessId, channel: "email", offset_minutes: offset, start_time_at_send: b.start_time },
            { onConflict: "booking_id,channel,offset_minutes,start_time_at_send", ignoreDuplicates: true })
          .select("id");
        if (claimErr) { summary.failed++; console.error("claim failed", claimErr.message); continue; }
        if (!claim?.length) { summary.already_sent++; continue; }

        try {
          const ok = await recordSend("appointment-reminder", email, () =>
            sendTemplateEmail("appointment-reminder", email, {
              idempotencyKey: `reminder-${b.id}-${offset}-${b.start_time}`,
              templateData,
            }));
          if (ok) summary.sent++;
          else {
            summary.failed++;
            await admin.from("booking_reminders_sent").update({ status: "failed", error: "recipient_suppressed" }).eq("id", claim[0].id);
          }
        } catch (e) {
          summary.failed++;
          await admin.from("booking_reminders_sent")
            .update({ status: "failed", error: (e instanceof Error ? e.message : String(e)).slice(0, 1000) })
            .eq("id", claim[0].id);
        }
      }
    }
  }

  return json(200, dryRun ? { dry_run: true, ...summary, would_send: wouldSend } : summary);
});
