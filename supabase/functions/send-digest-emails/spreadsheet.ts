import * as XLSX from 'npm:xlsx@0.18.5';
import { duration, type Appointment, type DigestKind } from './digest.ts';

const TZ = 'Europe/London';
export const SHEET_HEADER = ['Date', 'Time', 'Client', 'Service', 'Staff', 'Duration'];

export function slugBusiness(name: string): string {
  const slug = name.normalize('NFKD').replace(/[^\x00-\x7F]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'business';
}

export function sheetRows(appointments: Appointment[]): string[][] {
  return appointments.map(b => {
    const start = new Date(b.start_time);
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(start);
    const get = (n: string) => p.find(v => v.type === n)?.value ?? '';
    const time = start.toLocaleTimeString('en-GB', { timeZone: TZ, hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '');
    return [`${get('year')}-${get('month')}-${get('day')}`, time, b.customer_name ?? '', b.service_name, b.staff_name, duration(b.start_time, b.end_time)];
  });
}

export function buildDigestAttachment(kind: DigestKind, business: string, periodKey: string, appointments: Appointment[]) {
  const ws = XLSX.utils.aoa_to_sheet([SHEET_HEADER, ...sheetRows(appointments)]);
  ws['!cols'] = [12, 9, 24, 24, 18, 10].map(wch => ({ wch }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, kind === 'weekly' ? 'Week' : 'Tomorrow');
  const content = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }) as string;
  return { name: `${slugBusiness(business)}-${kind}-${periodKey}.xlsx`, content };
}
