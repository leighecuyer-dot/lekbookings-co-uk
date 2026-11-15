import { addWeeks, format } from "date-fns";

export const REPEAT_WEEKS = [1, 2, 3, 4, 5, 6, 8, 10, 12];
export const APPOINTMENT_TIMES = Array.from({ length: 96 }, (_, i) =>
  `${Math.floor(i / 4).toString().padStart(2, "0")}:${((i % 4) * 15).toString().padStart(2, "0")}`,
);
export interface ProposedAppointment { date: string; time: string; selected: boolean }
export interface ScheduleSource {
  id: string;
  business_id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  service_id: string | null;
  staff_id: string | null;
  start_time: string;
  end_time: string;
  reminder_email_consent: boolean;
}

export function localAppointment(iso: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export function appointmentStart(date: string, time: string, timezone: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new Error("Choose a valid date and time");
  const target = new Date(`${date}T${time}:00Z`);
  if (!Number.isFinite(target.getTime())) throw new Error("Choose a valid date and time");
  let candidate = target.getTime();
  for (let i = 0; i < 4; i++) {
    const shown = localAppointment(new Date(candidate).toISOString(), timezone);
    const delta = target.getTime() - new Date(`${shown.date}T${shown.time}:00Z`).getTime();
    if (delta === 0) return new Date(candidate);
    candidate += delta;
  }
  throw new Error("This time does not exist because the clocks change; choose another time");
}

export function proposeRepeats(source: ScheduleSource, weeks: number, count: number, timezone: string): ProposedAppointment[] {
  if (!REPEAT_WEEKS.includes(weeks) || !Number.isInteger(count) || count < 1 || count > 8) throw new Error("Choose 1–8 appointments and an available week interval");
  const local = localAppointment(source.start_time, timezone);
  return Array.from({ length: count }, (_, i) => ({
    date: format(addWeeks(new Date(`${local.date}T12:00:00`), weeks * (i + 1)), "yyyy-MM-dd"),
    time: local.time,
    selected: true,
  }));
}

export function scheduleRange(source: ScheduleSource, proposal: ProposedAppointment, timezone: string) {
  const duration = new Date(source.end_time).getTime() - new Date(source.start_time).getTime();
  if (duration <= 0) throw new Error("Appointment duration must be positive");
  const start = appointmentStart(proposal.date, proposal.time, timezone);
  return { start_time: start.toISOString(), end_time: new Date(start.getTime() + duration).toISOString() };
}

export function repeatPayload(source: ScheduleSource, proposal: ProposedAppointment, staffId: string | null, timezone: string, now: string) {
  return {
    business_id: source.business_id, customer_id: source.customer_id,
    customer_name: source.customer_name, customer_email: source.customer_email,
    customer_phone: source.customer_phone, service_id: source.service_id,
    staff_id: staffId, ...scheduleRange(source, proposal, timezone),
    status: "confirmed", notes: null,
    reminder_email_consent: source.reminder_email_consent,
    reminder_consent_at: source.reminder_email_consent ? now : null,
  };
}

export function proposalsOverlap(a: { start_time: string; end_time: string }, b: { start_time: string; end_time: string }) {
  return a.start_time < b.end_time && a.end_time > b.start_time;
}