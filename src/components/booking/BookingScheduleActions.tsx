import { useEffect, useState } from "react";
import { CalendarClock, Repeat2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { APPOINTMENT_TIMES, REPEAT_WEEKS, localAppointment, proposeRepeats, proposalsOverlap, repeatPayload, scheduleRange, type ProposedAppointment, type ScheduleSource } from "./schedulingRules";

interface Props {
  bookingId: string;
  businessId: string;
  timezone: string;
  staffList: { id: string; name: string }[];
  onSaved: () => void;
}

export function BookingScheduleActions({ bookingId, businessId, timezone, staffList, onSaved }: Props) {
  const [mode, setMode] = useState<"reschedule" | "repeat" | null>(null);
  const [source, setSource] = useState<ScheduleSource | null>(null);
  const [rows, setRows] = useState<ProposedAppointment[]>([]);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [weeks, setWeeks] = useState(6);
  const [count, setCount] = useState(1);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flags, setFlags] = useState<string[][]>([]);
  const [review, setReview] = useState<string[] | null>(null);
  const [checkError, setCheckError] = useState("");

  const begin = async (nextMode: "reschedule" | "repeat") => {
    setBusy(true);
    const { data, error } = await supabase.from("bookings").select("id,business_id,customer_id,customer_name,customer_email,customer_phone,service_id,staff_id,start_time,end_time,reminder_email_consent")
      .eq("id", bookingId).eq("business_id", businessId).single();
    setBusy(false);
    if (error || !data) { toast.error("Could not load this appointment"); return; }
    setSource(data); setStaffId(data.staff_id); setWeeks(6); setCount(1); setNotify(false);
    setReview(null); setFlags([]); setCheckError("");
    setRows(nextMode === "repeat" ? proposeRepeats(data, 6, 1, timezone) : [{ ...localAppointment(data.start_time, timezone), selected: true }]);
    setMode(nextMode);
  };

  // Check against all relevant bookings, not just the currently displayed day.
  useEffect(() => {
    if (!mode || !source) return;
    let active = true;
    setReview(null); setFlags([]); setCheckError("");
    const timer = window.setTimeout(async () => {
      try {
        const result = await checkClashes();
        if (active) setFlags(result);
      } catch (error) {
        if (active) setCheckError(error instanceof Error ? error.message : "Could not check clashes");
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [mode, source, rows, staffId, timezone]);

  async function checkClashes() {
    if (!source) return [];
    const ranges = rows.map((row) => row.selected ? scheduleRange(source, row, timezone) : null);
    return Promise.all(rows.map(async (row, index) => {
      const range = ranges[index];
      if (!row.selected || !range || !staffId) return [];
      const { data, error } = await supabase.rpc("review_booking_clashes", {
        p_business_id: businessId, p_staff_id: staffId,
        p_start_time: range.start_time, p_end_time: range.end_time,
        p_exclude_booking_id: mode === "reschedule" ? bookingId : undefined,
      });
      if (error) throw new Error("Could not check clashes. Please try again.");
      const warnings = Array.isArray(data) ? data.flatMap((item) =>
        typeof item === "object" && item !== null && "message" in item && typeof item.message === "string" ? [item.message] : []) : [];
      if (staffId && mode === "repeat" && ranges.some((other, i) => i !== index && other && proposalsOverlap(range, other))) {
        warnings.push("Overlaps another selected repeat");
      }
      return warnings;
    }));
  }

  const save = async (confirmed = false) => {
    if (!source || !mode || !rows.some((r) => r.selected)) return;
    setBusy(true);
    try {
      if (!confirmed) {
        const warnings = await checkClashes();
        setFlags(warnings);
        const listed = warnings.flatMap((items, index) => items.map((item) => `${rows[index].date} ${rows[index].time}: ${item}`));
        if (listed.length) { setReview(listed); return; }
      }
      let firstId = bookingId;
      if (mode === "reschedule") {
        const { data, error } = await supabase.from("bookings")
          .update({ ...scheduleRange(source, rows[0], timezone), staff_id: staffId })
          .eq("id", bookingId).eq("business_id", businessId).select("id").single();
        if (error || !data) throw new Error("Could not reschedule this appointment");
      } else {
        const now = new Date().toISOString();
        const payload = rows.filter((row) => row.selected).map((row) => ({
          id: crypto.randomUUID(), ...repeatPayload(source, row, staffId, timezone, now),
        }));
        const { error } = await supabase.from("bookings").insert(payload);
        if (error) throw new Error("Could not save repeat appointments");
        firstId = payload[0].id;
      }
      toast.success(mode === "reschedule" ? "Appointment rescheduled" : "Repeat appointments created");
      if (notify && source.customer_email) {
        try {
          const { data, error } = await supabase.functions.invoke("send-booking-confirmation", {
            body: mode === "reschedule"
              ? { bookingId: firstId, reason: "reschedule" }
              : { bookingId: firstId },
          });
          if (error || !data?.emailSent) toast.warning("Appointment saved, but email delivery could not be confirmed");
        } catch { toast.warning("Appointment saved, but confirmation could not be sent"); }
      }
      setMode(null); onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save appointments");
    } finally { setBusy(false); }
  };

  const regenerate = (nextWeeks: number, nextCount: number) => {
    if (!source) return;
    setWeeks(nextWeeks); setCount(nextCount);
    setRows(proposeRepeats(source, nextWeeks, nextCount, timezone));
  };
  const changeRow = (index: number, patch: Partial<ProposedAppointment>) =>
    setRows((prev) => prev.map((row, i) => i === index ? { ...row, ...patch } : row));

  return (
    <div className="space-y-3 border-b border-border pb-4">
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void begin("reschedule")}><CalendarClock className="mr-2 h-4 w-4" />Reschedule</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void begin("repeat")}><Repeat2 className="mr-2 h-4 w-4" />Repeat</Button>
      </div>
      {mode && source && <div className="space-y-3">
        <h3 className="font-medium">{mode === "repeat" ? "Repeat appointment" : "Reschedule appointment"}</h3>
        <p className="text-sm text-muted-foreground">{source.customer_name} · {Math.round((new Date(source.end_time).getTime() - new Date(source.start_time).getTime()) / 60000)} minutes</p>
        <div className="space-y-1">
          <Label htmlFor="schedule-staff">Staff</Label>
          <Select value={staffId ?? "unassigned"} onValueChange={(value) => setStaffId(value === "unassigned" ? null : value)} disabled={busy}>
            <SelectTrigger id="schedule-staff"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="unassigned">Unassigned</SelectItem>{staffList.map((staff) => <SelectItem key={staff.id} value={staff.id}>{staff.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {mode === "repeat" && <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1"><Label htmlFor="repeat-weeks">Repeat every N weeks</Label>
            <Select value={String(weeks)} onValueChange={(value) => regenerate(Number(value), count)} disabled={busy}>
              <SelectTrigger id="repeat-weeks"><SelectValue /></SelectTrigger><SelectContent>{REPEAT_WEEKS.map((n) => <SelectItem key={n} value={String(n)}>{n} weeks</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label htmlFor="repeat-count">How many</Label>
            <Select value={String(count)} onValueChange={(value) => regenerate(weeks, Number(value))} disabled={busy}>
              <SelectTrigger id="repeat-count"><SelectValue /></SelectTrigger><SelectContent>{Array.from({ length: 8 }, (_, i) => i + 1).map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>}
        {rows.map((row, index) => <div key={index} className="space-y-2 border-b border-border pb-3">
          {mode === "repeat" && <div className="flex items-center gap-2"><Checkbox id={`repeat-${index}`} checked={row.selected} disabled={busy} onCheckedChange={(value) => changeRow(index, { selected: value === true })} /><Label htmlFor={`repeat-${index}`}>Appointment {index + 1}</Label></div>}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] gap-2">
            <div className="min-w-0 space-y-1"><Label htmlFor={`schedule-date-${index}`}>Date</Label><Input className="min-w-0 w-full" id={`schedule-date-${index}`} type="date" value={row.date} disabled={busy || !row.selected} onChange={(event) => changeRow(index, { date: event.target.value })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={`schedule-time-${index}`}>Time</Label><Select value={row.time} disabled={busy || !row.selected} onValueChange={(time) => changeRow(index, { time })}><SelectTrigger id={`schedule-time-${index}`}><SelectValue /></SelectTrigger><SelectContent>{(APPOINTMENT_TIMES.includes(row.time) ? APPOINTMENT_TIMES : [...APPOINTMENT_TIMES, row.time].sort()).map((time) => <SelectItem key={time} value={time}>{time}</SelectItem>)}</SelectContent></Select></div>
          </div>
          {flags[index]?.map((message, i) => <p key={i} className="text-sm text-destructive">{message}</p>)}
        </div>)}
        {checkError && <p className="text-sm text-destructive">{checkError}</p>}
        <div className="flex items-start gap-2"><Checkbox id="schedule-notify" checked={notify} disabled={busy || !source.customer_email} onCheckedChange={(value) => setNotify(value === true)} /><Label htmlFor="schedule-notify">{mode === "repeat" ? "Send one confirmation" : "Notify client of new time"}</Label></div>
        {review && <div role="alert" className="space-y-2 border border-destructive p-3">
          <p className="font-medium">Clashes found — save anyway?</p>
          <ul className="list-disc pl-4 text-sm">{review.map((message, index) => <li key={index}>{message}</li>)}</ul>
          <Button variant="destructive" className="w-full" disabled={busy} onClick={() => void save(true)}>Confirm and save anyway</Button>
        </div>}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => setMode(null)}>Close panel</Button>
          <Button disabled={busy || !rows.some((r) => r.selected) || !!review} onClick={() => void save()}>{busy ? "Saving…" : mode === "repeat" ? "Create repeats" : "Save new time"}</Button>
        </div>
      </div>}
    </div>
  );
}