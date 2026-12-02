import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { authenticateCronRequest } from '../_shared/cron-auth.ts';
import { canRetry, digestPeriod, GUILD_HAIR_ID, renderDigest, shouldProcessDigest, validRecipients, type DigestKind } from './digest.ts';
import { buildDigestAttachment } from './spreadsheet.ts';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
const Body = z.object({ kind: z.enum(['weekly', 'nightly']).optional(), business_id: z.string().uuid().optional(), dry_run: z.boolean().optional(), force: z.boolean().optional(), resend: z.boolean().optional() }).strict();
Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json(405, { error: 'Use POST' });
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !serviceKey) return json(500, { error: 'Sending service configuration is missing' });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const provided = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const cronSecret = Deno.env.get('CRON_SECRET');
  let authorized = !!provided && ((!!serviceKey && provided === serviceKey) || (!!cronSecret && provided === cronSecret));
  if (!authorized && provided && Deno.env.get('LOVABLE_CRON_SECRET')) authorized = authenticateCronRequest(req) === null;
  if (!authorized && provided) {
    const { data } = await admin.rpc('verify_reminders_cron_secret', { token: provided });
    authorized = data === true;
  }
  if (!authorized) return json(401, { error: 'Unauthorized' });
  let input: unknown;
  try { const raw = await req.text(); input = raw.trim() ? JSON.parse(raw) : {}; } catch { return json(400, { error: 'Invalid JSON body' }); }
  const parsed = Body.safeParse(input);
  if (!parsed.success) return json(400, { error: parsed.error.flatten() });
  const body = parsed.data;
  const apiKey = Deno.env.get('BREVO_API_KEY');
  if (!body.dry_run && !apiKey) return json(503, { error: 'BREVO_API_KEY is not configured. Add it in Project Settings > Secrets.' });
  try {
    let query = admin.from('business_digest_settings').select('business_id,weekly_enabled,nightly_enabled,recipient_emails').neq('business_id', GUILD_HAIR_ID);
    if (body.business_id) query = query.eq('business_id', body.business_id);
    const { data: settings, error } = await query;
    if (error) throw new Error(error.message);
    const results: unknown[] = [];
    const now = new Date();
    for (const s of settings ?? []) {
      const recipients = validRecipients(s.recipient_emails ?? []);
      if (!recipients.length || recipients.length > 5) continue;
      const kinds: DigestKind[] = body.kind ? [body.kind] : ['weekly', 'nightly'];
      for (const kind of kinds) {
        if (!shouldProcessDigest(s.business_id, kind === 'weekly' ? s.weekly_enabled : s.nightly_enabled, recipients, kind, now, body.force)) continue;
        const period = digestPeriod(kind, now);
        const { data: biz, error: bizError } = await admin.from('businesses').select('name').eq('id', s.business_id).single();
        if (bizError) throw new Error(bizError.message);
        const { data: bookings, error: bookingError } = await admin.from('bookings')
          .select('start_time,end_time,customer_name,services(name),staff(name)')
          .eq('business_id', s.business_id).in('status', ['pending', 'confirmed']).gte('start_time', period.from).lt('start_time', period.to).order('start_time');
        if (bookingError) throw new Error(bookingError.message);
        const nameOf = (relation: unknown) => {
          const v = Array.isArray(relation) ? relation[0] : relation;
          return v && typeof v === 'object' && 'name' in v ? String(v.name ?? '') : '';
        };
        const appointments = (bookings ?? []).map(b => ({ ...b, service_name: nameOf(b.services) || 'Appointment', staff_name: nameOf(b.staff) }));
        const rendered = renderDigest(kind, biz.name, period.days, appointments);
        const base = { business_id: s.business_id, kind, period_key: period.period_key, recipients, appointment_count: appointments.length, subject: rendered.subject };
        const { data: existing, error: existingError } = await admin.from('digest_sends').select('id,status,attempts').eq('business_id', s.business_id).eq('kind', kind).eq('period_key', period.period_key).maybeSingle();
        if (existingError) throw new Error(existingError.message);
        const eligible = !existing || canRetry(existing.status, existing.attempts) || (body.resend === true && existing.status !== 'sending');
        if (body.dry_run) { results.push({ ...base, status: eligible ? 'would_send' : 'already_sent', dry_run: true }); continue; }
        if (!eligible) { results.push({ ...base, status: 'already_sent' }); continue; }
        // Conditional update prevents concurrent retry/resend ticks claiming the same row.
        const claimQuery = existing ? admin.from('digest_sends').update({ status: 'sending', attempts: existing.attempts + 1, error: null, recipients, appointment_count: appointments.length })
          .eq('id', existing.id).eq('status', existing.status).eq('attempts', existing.attempts) : admin.from('digest_sends').upsert({ business_id: s.business_id, kind, period_key: period.period_key, recipients, appointment_count: appointments.length }, { onConflict: 'business_id,kind,period_key', ignoreDuplicates: true });
        const { data: claims, error: claimError } = await claimQuery.select('id,attempts');
        if (claimError) throw new Error(claimError.message);
        const claim = claims?.[0];
        if (!claim) { results.push({ ...base, status: 'already_sent' }); continue; }
        let providerStatus: number | undefined;
        let messageId: string | undefined;
        try {
          const response = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'Content-Type': 'application/json', 'api-key': apiKey ?? '' }, body: JSON.stringify({ sender: { name: 'LEK Bookings', email: 'noreply@lekbookings.co.uk' }, to: recipients.map(email => ({ email })), ...rendered, attachment: [buildDigestAttachment(kind, biz.name, period.period_key, appointments)] }), signal: AbortSignal.timeout(30000) });
          providerStatus = response.status;
          const raw = await response.text();
          // Never persist arbitrary provider response text, which could echo a credential.
          if (!response.ok) {
            let code = '';
            try { const value = JSON.parse(raw).code; if (typeof value === 'string' && /^[a-z_]{1,60}$/i.test(value)) code = value; } catch { /* no structured code */ }
            throw new Error(`Brevo HTTP ${response.status}${code ? ` (${code})` : ''}`);
          }
          const payload = JSON.parse(raw);
          if (typeof payload.messageId !== 'string') throw new Error('Brevo accepted the request without a messageId');
          messageId = payload.messageId;
        } catch (error) {
          const safeError = error instanceof Error && /^Brevo (HTTP \d{3}( \([a-z_]+\))?|accepted the request without a messageId)$/.test(error.message) ? error.message : 'Brevo request failed or timed out; review provider delivery before manually resending';
          const { error: logError } = await admin.from('digest_sends').update({ status: 'failed', error: safeError }).eq('id', claim.id).eq('status', 'sending').eq('attempts', claim.attempts);
          results.push({ ...base, status: 'failed', provider_status: providerStatus, error: safeError, log_error: logError?.message });
          continue;
        }
        const { error: logError } = await admin.from('digest_sends').update({ status: 'sent', sent_at: new Date().toISOString(), brevo_message_id: messageId, appointment_count: appointments.length, recipients }).eq('id', claim.id).eq('status', 'sending').eq('attempts', claim.attempts);
        // If logging fails after Brevo accepts, leave 'sending' rather than allowing a duplicate retry.
        results.push({ ...base, status: logError ? 'accepted_log_failed' : 'sent', provider_status: providerStatus, messageId, log_error: logError?.message });
      }
    }
    return json(200, { dry_run: !!body.dry_run, results });
  } catch (error) { return json(500, { error: error instanceof Error ? error.message : 'Digest processing failed' }); }
});
