import React, { useCallback, useEffect, useMemo, useState } from "react";
import { loadXlsx } from "@/lib/xlsx";
import { toast } from "sonner";
import { AlertTriangle, Download, MapPin, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatMinutes, mapsLink, visitService } from "@/lib/crm.service";
import type { Customer, StaffLite, Visit } from "@/lib/crm.types";
import { PeriodPicker, periodRange, visitFlags, type Period } from "./VisitsTab";
import { Stat } from "./CustomersTab";

interface Props {
  customers: Customer[];
  staff: StaffLite[];
}

interface FieldDay {
  key: string;
  userId: string;
  name: string;
  day: string;
  first: Visit;
  lastOut: string | null;
  visits: number;
  minutesInVisits: number;
  flags: number;
}

const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(iso));
const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "—");

/** Field days built from the visits: first check-in, last check-out, number of visits, GPS issues. */
export function AttendanceTab({ customers, staff }: Props) {
  const [period, setPeriod] = useState<Period>("week");
  const [visits, setVisits] = useState<Visit[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { from, to } = periodRange(period);
      setVisits(await visitService.list(from, to));
    } catch (e: any) {
      toast.error(e?.message || "Could not load");
    } finally {
      setLoading(false);
    }
  }, [period]);
  useEffect(() => {
    void load();
  }, [load]);

  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);

  const days = useMemo(() => {
    const m = new Map<string, FieldDay>();
    const sorted = [...visits].sort((a, b) => a.check_in_at.localeCompare(b.check_in_at));
    for (const v of sorted) {
      const day = dayKey(v.check_in_at);
      const key = `${v.user_id}|${day}`;
      const d = m.get(key) || { key, userId: v.user_id, name: v.staff_name, day, first: v, lastOut: null, visits: 0, minutesInVisits: 0, flags: 0 };
      d.visits += 1;
      if (v.check_out_at) {
        d.minutesInVisits += Math.max(0, Math.round((Date.parse(v.check_out_at) - Date.parse(v.check_in_at)) / 60000));
        if (!d.lastOut || v.check_out_at > d.lastOut) d.lastOut = v.check_out_at;
      }
      if (visitFlags(v, v.customer_id ? custById.get(v.customer_id) : undefined).length) d.flags += 1;
      m.set(key, d);
    }
    return [...m.values()].sort((a, b) => b.day.localeCompare(a.day) || a.name.localeCompare(b.name));
  }, [visits, custById]);

  // reps who report into this person and made no visit in the period
  const fieldStaff = staff.filter((s) => s.active && s.role === "Medical Rep");
  const absent = fieldStaff.filter((s) => !days.some((d) => d.userId === s.user_id));

  const exportXlsx = async () => {
    const data = days.map((d) => ({
      Date: d.day,
      Staff: d.name,
      "First check-in": hm(d.first.check_in_at),
      "First place": d.first.place_name,
      "Last check-out": hm(d.lastOut),
      Visits: d.visits,
      "Time in visits": formatMinutes(d.minutesInVisits),
      "Visits with GPS flags": d.flags,
      "First check-in map": mapsLink(d.first.check_in_lat, d.first.check_in_lng) || "",
    }));
    const XLSX = await loadXlsx();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Field days");
    XLSX.writeFile(wb, `larenex-field-days-${period}-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" className="h-9" onClick={() => void load()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={exportXlsx}>
            <Download className="size-3.5" /> Excel
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Field days" value={days.length} />
        <Stat label="Avg. visits / day" value={days.length ? (days.reduce((s, d) => s + d.visits, 0) / days.length).toFixed(1) : "0"} />
        <Stat label="Days with GPS flags" value={days.filter((d) => d.flags > 0).length} warn />
        <Stat label="Reps with no visit" value={absent.length} hint={absent.slice(0, 3).map((a) => a.display_name).join(", ")} warn={absent.length > 0} />
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="p-2.5 font-semibold">Day</th>
              <th className="p-2.5 font-semibold">Staff</th>
              <th className="p-2.5 font-semibold">First check-in</th>
              <th className="p-2.5 font-semibold">Last check-out</th>
              <th className="p-2.5 font-semibold">Visits</th>
              <th className="p-2.5 font-semibold">In visits</th>
              <th className="p-2.5 font-semibold">GPS</th>
            </tr>
          </thead>
          <tbody>
            {days.length === 0 && (
              <tr>
                <td colSpan={7} className="p-8 text-center text-muted-foreground">
                  {loading ? "Loading…" : "No field activity in this period."}
                </td>
              </tr>
            )}
            {days.map((d) => {
              const map = mapsLink(d.first.check_in_lat, d.first.check_in_lng);
              return (
                <tr key={d.key} className="border-t">
                  <td className="p-2.5 whitespace-nowrap">{new Date(`${d.day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })}</td>
                  <td className="p-2.5 font-semibold">{d.name}</td>
                  <td className="p-2.5">
                    <span className="font-mono">{hm(d.first.check_in_at)}</span>
                    <span className="ml-1 text-[10px] text-muted-foreground">{d.first.place_name}</span>
                    {map && (
                      <a href={map} target="_blank" rel="noreferrer" className="ml-1 inline-flex text-brand" title="Open in Maps">
                        <MapPin className="size-3" />
                      </a>
                    )}
                  </td>
                  <td className="p-2.5 font-mono">{hm(d.lastOut)}</td>
                  <td className="p-2.5 font-mono font-bold">{d.visits}</td>
                  <td className="p-2.5 font-mono">{formatMinutes(d.minutesInVisits)}</td>
                  <td className="p-2.5">
                    {d.flags ? (
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                        <AlertTriangle className="size-3" /> {d.flags} flagged
                      </span>
                    ) : (
                      <span className="text-[10px] font-semibold text-emerald-700">OK</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
