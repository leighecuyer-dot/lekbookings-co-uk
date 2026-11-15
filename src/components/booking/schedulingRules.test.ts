import { describe, it, expect } from "vitest";
import { APPOINTMENT_TIMES, REPEAT_WEEKS, appointmentStart, proposeRepeats, repeatPayload, scheduleRange, proposalsOverlap, type ScheduleSource } from "./schedulingRules";

const source: ScheduleSource = {
  id: "original", business_id: "salon", customer_id: "client",
  customer_name: "Test client", customer_email: "client@example.com", customer_phone: "07123456789",
  service_id: "service", staff_id: "staff", start_time: "2026-11-16T10:00:00Z",
  end_time: "2026-11-16T11:30:00Z", reminder_email_consent: true,
};
describe("appointment scheduling rules", () => {
  it("offers times in 15-minute steps", () => {
    expect(APPOINTMENT_TIMES).toHaveLength(96);
    expect(APPOINTMENT_TIMES.slice(0, 5)).toEqual(["00:00", "00:15", "00:30", "00:45", "01:00"]);
    expect(APPOINTMENT_TIMES.at(-1)).toBe("23:45");
  });
  it("keeps the original 90-minute duration when rescheduling", () => {
    expect(scheduleRange(source, { date: "2026-12-01", time: "14:15", selected: true }, "Europe/London"))
      .toEqual({ start_time: "2026-12-01T14:15:00.000Z", end_time: "2026-12-01T15:45:00.000Z" });
  });
  it("defaults to the same local time six weeks later, then every six weeks", () => {
    expect(proposeRepeats(source, 6, 2, "Europe/London")).toEqual([
      { date: "2026-12-28", time: "10:00", selected: true },
      { date: "2027-02-08", time: "10:00", selected: true },
    ]);
  });
  it("only permits the requested intervals", () => {
    expect(REPEAT_WEEKS).toEqual([1, 2, 3, 4, 5, 6, 8, 10, 12]);
    expect(() => proposeRepeats(source, 7, 1, "Europe/London")).toThrow();
  });
  it("allows 1–8 repeats but not zero or nine", () => {
    expect(proposeRepeats(source, 6, 8, "Europe/London")).toHaveLength(8);
    expect(() => proposeRepeats(source, 6, 0, "Europe/London")).toThrow();
    expect(() => proposeRepeats(source, 6, 9, "Europe/London")).toThrow();
  });
  it("copies the linked client, service and consent, not notes or payment state", () => {
    const now = "2026-11-15T22:36:00Z";
    const row = repeatPayload(source, proposeRepeats(source, 6, 1, "Europe/London")[0], source.staff_id, "Europe/London", now);
    expect(row).toMatchObject({ customer_id: "client", customer_name: "Test client", customer_email: "client@example.com", customer_phone: "07123456789", service_id: "service", staff_id: "staff", status: "confirmed", notes: null, reminder_email_consent: true, reminder_consent_at: now });
    expect(row).not.toHaveProperty("id");
    expect(row).not.toHaveProperty("amount_paid");
  });
  it("does not invent consent for repeats", () => {
    expect(repeatPayload({ ...source, reminder_email_consent: false }, proposeRepeats(source, 6, 1, "Europe/London")[0], null, "Europe/London", "now").reminder_consent_at).toBeNull();
  });
  it("preserves local appointment time across British summer time", () => {
    expect(appointmentStart("2027-07-01", "10:00", "Europe/London").toISOString()).toBe("2027-07-01T09:00:00.000Z");
    expect(() => appointmentStart("2027-03-28", "01:30", "Europe/London")).toThrow();
  });
  it("flags overlaps but not touching appointments", () => {
    expect(proposalsOverlap(source, { start_time: "2026-11-16T11:00:00Z", end_time: "2026-11-16T12:00:00Z" })).toBe(true);
    expect(proposalsOverlap(source, { start_time: "2026-11-16T11:30:00Z", end_time: "2026-11-16T12:00:00Z" })).toBe(false);
  });
});