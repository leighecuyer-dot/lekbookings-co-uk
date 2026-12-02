import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useBusiness } from '@/contexts/BusinessContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';

export function AppointmentDigestCard() {
  const { currentBusiness, currentRole } = useBusiness();
  const canEdit = currentRole?.role === 'owner' || currentRole?.role === 'admin';
  const [weekly, setWeekly] = useState(false);
  const [nightly, setNightly] = useState(false);
  const [recipients, setRecipients] = useState('');
  const [lastSent, setLastSent] = useState<{ weekly?: string; nightly?: string }>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    setWeekly(false); setNightly(false); setRecipients(''); setLastSent({}); setLoadError(false); setLoading(true);
    if (!currentBusiness) { setLoading(false); return; }
    Promise.all([
      supabase.from('business_digest_settings').select('weekly_enabled,nightly_enabled,recipient_emails').eq('business_id', currentBusiness.id).maybeSingle(),
      supabase.from('digest_sends').select('sent_at').eq('business_id', currentBusiness.id).eq('kind', 'weekly').eq('status', 'sent').order('sent_at', { ascending: false }).limit(1),
      supabase.from('digest_sends').select('sent_at').eq('business_id', currentBusiness.id).eq('kind', 'nightly').eq('status', 'sent').order('sent_at', { ascending: false }).limit(1),
    ]).then(([settings, weeklyHistory, nightlyHistory]) => {
      if (!active) return;
      if (settings.error || weeklyHistory.error || nightlyHistory.error) { setLoadError(true); setLoading(false); return; }
      setWeekly(settings.data?.weekly_enabled ?? false);
      setNightly(settings.data?.nightly_enabled ?? false);
      setRecipients((settings.data?.recipient_emails ?? []).join(', '));
      setLastSent({ weekly: weeklyHistory.data?.[0]?.sent_at ?? undefined, nightly: nightlyHistory.data?.[0]?.sent_at ?? undefined }); setLoading(false);
    });
    return () => { active = false; };
  }, [currentBusiness?.id]);
  const save = async () => {
    if (!currentBusiness || !canEdit || loadError) return;
    const emails = [...new Set(recipients.split(',').map(v => v.trim().toLowerCase()).filter(Boolean))];
    if (emails.length > 5 || emails.some(v => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v))) {
      toast.error('Enter up to 5 valid email addresses, separated by commas'); return;
    }
    if ((weekly || nightly) && !emails.length) { toast.error('Enter a recipient email before enabling digests'); return; }
    if (emails.includes('craigandhelen@guildhair.co.uk') || (currentBusiness.id === '4a23b258-756c-4ea2-b2d8-74cee963ee06' && (weekly || nightly))) {
      toast.error('Appointment digests are not enabled for Guild Hair'); return;
    }
    setSaving(true);
    const { error } = await supabase.from('business_digest_settings').upsert({ business_id: currentBusiness.id, weekly_enabled: weekly, nightly_enabled: nightly, recipient_emails: emails }, { onConflict: 'business_id' });
    setSaving(false);
    if (error) toast.error('Could not save appointment digest emails'); else toast.success('Appointment digest emails saved');
  };
  const date = (value?: string) => value ? new Date(value).toLocaleString('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
  return <Card className="border-0 shadow-soft">
    <CardHeader><CardTitle className="flex items-center gap-2"><Mail className="h-5 w-5" />Appointment digest emails</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {loadError ? <p className="text-sm text-destructive">Could not load appointment digest settings. Please refresh before saving.</p> : loading ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div><Label htmlFor="digest-weekly">Weekly printable email (Mondays 7am)</Label><p className="text-xs text-muted-foreground">Last sent: {date(lastSent.weekly)}</p></div>
          <Switch id="digest-weekly" checked={weekly} onCheckedChange={setWeekly} disabled={!canEdit || saving} />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <div><Label htmlFor="digest-nightly">Nightly email for tomorrow (9pm)</Label><p className="text-xs text-muted-foreground">Last sent: {date(lastSent.nightly)}</p></div>
          <Switch id="digest-nightly" checked={nightly} onCheckedChange={setNightly} disabled={!canEdit || saving} />
        </div>
        <div className="space-y-2"><Label htmlFor="digest-recipients">Recipient email(s)</Label><Input id="digest-recipients" value={recipients} onChange={e => setRecipients(e.target.value)} disabled={!canEdit || saving} placeholder="name@example.com, another@example.com" /><p className="text-xs text-muted-foreground">Up to 5 email addresses, separated by commas. Times are UK time.</p></div>
        {canEdit ? <Button className="w-full" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save appointment digests'}</Button> : <p className="text-xs text-muted-foreground">Only owners and admins can change these.</p>}
      </>}
    </CardContent>
  </Card>;
}
