export type DigestKind = 'weekly' | 'nightly';
const TZ = 'Europe/London';
export const GUILD_HAIR_ID = '4a23b258-756c-4ea2-b2d8-74cee963ee06';
export const BLOCKED_RECIPIENT = 'craigandhelen@guildhair.co.uk';
export function validRecipients(values: string[]): string[] {
  return [...new Set(values.map(v => v.trim().toLowerCase()))].filter(v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v !== BLOCKED_RECIPIENT);
}
export function londonDate(date: Date): string {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (name: string) => p.find(v => v.type === name)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}
// Convert London local midnight without assuming every day is 24 hours (BST/GMT).
export function londonMidnight(day: string): string {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date(utc)));
  return new Date(utc - hour * 3600000).toISOString();
}
export function digestPeriod(kind: DigestKind, now: Date) {
  const today = londonDate(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const first = kind === 'nightly' ? addDays(today, 1) : addDays(today, -((weekday + 6) % 7));
  const days = Array.from({ length: kind === 'weekly' ? 7 : 1 }, (_, i) => addDays(first, i));
  return { period_key: first, days, from: londonMidnight(first), to: londonMidnight(addDays(first, days.length)) };
}
export function inWindow(kind: DigestKind, now: Date): boolean {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return kind === 'nightly' ? hour >= 21 && hour < 23 : new Date(`${londonDate(now)}T12:00:00Z`).getUTCDay() === 1 && hour >= 7 && hour < 9;
}
export function canRetry(status: string, attempts: number): boolean { return status === 'failed' && attempts < 3; }
export function shouldProcessDigest(businessId: string, enabled: boolean, recipients: string[], kind: DigestKind, now: Date, force = false): boolean {
  return businessId !== GUILD_HAIR_ID && enabled && recipients.length > 0 && recipients.length <= 5 && (force || inWindow(kind, now));
}
export interface Appointment {
  start_time: string; end_time: string; customer_name: string | null;
  service_name: string; staff_name: string;
}
function dateLabel(day: string, short = false): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { timeZone: TZ, weekday: short ? 'short' : 'long', day: 'numeric', month: short ? 'short' : 'long' }).replace(/,/g, '');
}
export function duration(start: string, end: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 60000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
}
function escape(value: string): string { return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c)); }
export function renderDigest(kind: DigestKind, business: string, days: string[], appointments: Appointment[]) {
  const count = appointments.length;
  const subject = kind === 'weekly' ? `${business} – appointments for week of ${dateLabel(days[0], true)} (${count})` : count ? `${business} – tomorrow, ${dateLabel(days[0], true)} (${count} appointments)` : `${business} – no bookings tomorrow`;
  const footer = `Sent by LEK Bookings for ${business}. Change these emails in Settings > Notifications.`;
  const title = kind === 'weekly' ? `Appointments for week of ${dateLabel(days[0], true)}` : `Tomorrow (${dateLabel(days[0])})`;
  const text = [`${business} – ${title}`, `Total: ${count} appointments`];
  const cell = 'padding:10px 8px;border-bottom:1px solid #ccc;text-align:left;vertical-align:top';
  const sections = days.map(day => {
    const rows = appointments.filter(b => londonDate(new Date(b.start_time)) === day);
    const heading = `${dateLabel(day)} (${rows.length} appointments)`;
    text.push('', heading);
    if (!rows.length) text.push(kind === 'nightly' ? `No bookings tomorrow (${dateLabel(day)})` : 'No bookings');
    const htmlRows = rows.map(b => {
      const time = new Date(b.start_time).toLocaleTimeString('en-GB', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '');
      const values = [time, b.customer_name ?? '', b.service_name, b.staff_name, duration(b.start_time, b.end_time)];
      text.push(values.join(' | '));
      return `<tr>${values.map(v => `<td style="${cell}">${escape(v)}</td>`).join('')}</tr>`;
    }).join('');
    return `<section class="day"><h2 style="font-size:18px;margin:24px 0 10px">${escape(heading)}</h2>${rows.length ? `<table style="border-collapse:collapse;width:100%;table-layout:fixed;font-size:14px"><thead><tr>${['Time','Client','Service','Staff','Duration'].map(v => `<th style="${cell}">${v}</th>`).join('')}</tr></thead><tbody>${htmlRows}</tbody></table>` : `<p>${kind === 'nightly' ? escape(`No bookings tomorrow (${dateLabel(day)})`) : 'No bookings'}</p>`}</section>`;
  }).join('');
  text.push('', footer);
  const htmlContent = `<!doctype html><html><head><meta charset="UTF-8"><style>@media print{tr{page-break-inside:avoid;break-inside:avoid}thead{display:table-header-group}.day{break-inside:avoid-page;page-break-inside:avoid}h2{break-after:avoid;page-break-after:avoid}}</style></head><body style="margin:0;background:#fff;color:#000;font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="padding:24px"><div style="max-width:700px;margin:auto;overflow-wrap:anywhere"><h1 style="font-size:24px">${escape(business)}</h1><p>${escape(title)}<br>Total: ${count} appointments</p>${kind === 'weekly' && count === 0 ? '<p>No bookings this week.</p>' : ''}${sections}<p style="border-top:1px solid #ccc;margin-top:24px;padding-top:12px">${escape(footer)}</p></div></td></tr></table></body></html>`;
  return { subject, htmlContent, textContent: text.join('\n') };
}
