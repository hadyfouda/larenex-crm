import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, RefreshCw, TrendingUp, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { todayCairo } from "@/lib/weekly-plan.service";
import type { StaffLite } from "@/lib/crm.types";
import { downloadSalesTemplate, parseSalesFile, quarterOf, ratio, salesService, totals, type SalesRow, type SalesTotals } from "@/lib/sales.service";
import { AchievementDonut } from "./AchievementDonut";

interface Props {
  userId: string;
  role: string;
  staff: StaffLite[];
  canImport: boolean;
}

type Period = "month" | "quarter" | "ytd";
const PERIOD_LABEL: Record<Period, string> = { month: "Month", quarter: "Quarter", ytd: "Year to date" };

const monthLabel = (m: string) => new Date(`${m}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonth = (m: string) => new Date(`${m}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const shiftMonth = (m: string, n: number) => {
  const d = new Date(`${m}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const num = (n: number, d = 0) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
function ratioTone(r: number) {
  if (r >= 100) return "text-emerald-700";
  if (r >= 80) return "text-amber-700";
  return "text-red-600";
}

/** Sales vs. target per product, for the rep (own) or the manager (team). */
export function SalesTab({ userId, role, staff, canImport }: Props) {
  const thisMonth = `${todayCairo().slice(0, 7)}-01`;
  const [month, setMonth] = useState(thisMonth);
  const [period, setPeriod] = useState<Period>("month");
  const [repFilter, setRepFilter] = useState<string>("all");
  const [rows, setRows] = useState<SalesRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [loadedAt, setLoadedAt] = useState(new Date());

  const year = month.slice(0, 4);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await salesService.list(`${year}-01-01`, `${year}-12-01`));
      setLoadedAt(new Date());
    } catch (e: any) {
      toast.error(e?.message || "Could not load sales");
    } finally {
      setLoading(false);
    }
  }, [year]);
  useEffect(() => {
    void load();
  }, [load]);

  const isRep = role === "Medical Rep";
  const names = useMemo(() => new Map(staff.map((s) => [s.user_id, s.display_name])), [staff]);
  const repIds = useMemo(() => Array.from(new Set(rows.map((r) => r.rep_id))), [rows]);
  const scoped = useMemo(() => rows.filter((r) => (isRep ? r.rep_id === userId : repFilter === "all" || r.rep_id === repFilter)), [rows, isRep, userId, repFilter]);

  const [qFrom, qTo] = quarterOf(month);
  const range: [string, string] = period === "month" ? [month, month] : period === "quarter" ? [qFrom, qTo] : [`${year}-01-01`, month];
  const inRange = (r: SalesRow, [a, b]: [string, string]) => r.month >= a && r.month <= b;
  const periodRows = scoped.filter((r) => inRange(r, range));
  const t = totals(periodRows);
  const qTotals = totals(scoped.filter((r) => inRange(r, [qFrom, qTo])));
  const ytdTotals = totals(scoped.filter((r) => inRange(r, [`${year}-01-01`, `${year}-12-01`])));

  const byProduct = useMemo(() => {
    const m = new Map<string, SalesTotals & { code: string; name: string }>();
    for (const r of periodRows) {
      const key = (r.product_code || r.product_name).toLowerCase();
      const cur = m.get(key) || { code: r.product_code || "", name: r.product_name, ...totals([]) };
      const add = totals([cur, r]);
      m.set(key, { ...cur, ...add });
    }
    return [...m.values()].sort((a, b) => b.sales_value - a.sales_value);
  }, [periodRows]);

  const byRep = useMemo(() => {
    const m = new Map<string, SalesRow[]>();
    for (const r of rows.filter((x) => inRange(x, range))) m.set(r.rep_id, [...(m.get(r.rep_id) || []), r]);
    return [...m.entries()].map(([id, rs]) => ({ id, name: names.get(id) || "Rep", ...totals(rs) })).sort((a, b) => ratio(b.sales_value, b.target_value) - ratio(a.sales_value, a.target_value));
  }, [rows, range[0], range[1], names]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodText = period === "month" ? monthLabel(month) : period === "quarter" ? `${shortMonth(qFrom)}–${shortMonth(qTo)} ${year}` : `Jan–${shortMonth(month)} ${year}`;
  const who = isRep ? "All your lines" : repFilter === "all" ? "Your team" : names.get(repFilter) || "Rep";

  const exportExcel = () => {
    const data = byProduct.map((p) => ({
      "Product code": p.code,
      "Product name": p.name,
      "Sales units": Number(p.sales_units.toFixed(2)),
      "Sales value": Number(p.sales_value.toFixed(2)),
      "Target Unit": Number(p.target_units.toFixed(2)),
      "Target value": Number(p.target_value.toFixed(2)),
      Ratio: Number(ratio(p.sales_value, p.target_value).toFixed(2)),
      "Sales points": Number(p.sales_points.toFixed(2)),
      "Target points": Number(p.target_points.toFixed(2)),
      "Points ratio": Number(ratio(p.sales_points, p.target_points).toFixed(2)),
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Sales");
    XLSX.writeFile(wb, `larenex-sales-${range[0].slice(0, 7)}_${range[1].slice(0, 7)}.xlsx`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-lg font-black tracking-tight">
            <TrendingUp className="size-5 text-brand" /> {isRep ? "My Sales" : "Sales"}
          </h3>
          <p className="text-xs text-muted-foreground">
            {periodText} · {who}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex rounded-lg border p-0.5 text-xs font-bold">
            {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => (
              <button key={p} type="button" onClick={() => setPeriod(p)} className={`rounded-md px-3 py-1.5 cursor-pointer ${period === p ? "bg-primary text-primary-foreground" : "text-primary"}`}>
                {PERIOD_LABEL[p]}
              </button>
            ))}
          </div>
          <Button variant="outline" size="icon" className="size-9" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Previous month">
            <ChevronLeft className="size-4" />
          </Button>
          <div className="min-w-32 text-center text-sm font-bold">{monthLabel(month)}</div>
          <Button variant="outline" size="icon" className="size-9" disabled={month >= thisMonth} onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Next month">
            <ChevronRight className="size-4" />
          </Button>
          {!isRep && (
            <select value={repFilter} onChange={(e) => setRepFilter(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-xs font-semibold">
              <option value="all">All team</option>
              {repIds
                .map((id) => ({ id, name: names.get(id) || "Rep" }))
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </select>
          )}
          <Button variant="ghost" size="icon" className="size-9" onClick={() => void load()} aria-label="Refresh">
            <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {byProduct.length > 0 && (
            <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={exportExcel}>
              <Download className="size-3.5" /> Excel
            </Button>
          )}
          {canImport && (
            <Button size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={() => setImportOpen(true)}>
              <Upload className="size-3.5" /> Import sales
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card label="Sales value" value={num(t.sales_value)} hint={`${num(t.sales_units, 2)} units`} />
        <Card label="Target value" value={num(t.target_value)} hint={`${num(t.target_units, 2)} units`} />
        <Card label="Achievement (value)" value={`${ratio(t.sales_value, t.target_value).toFixed(2)}%`} tone={ratioTone(ratio(t.sales_value, t.target_value))} hint={`Units ${ratio(t.sales_units, t.target_units).toFixed(1)}%`} />
        <Card label="Achievement (points)" value={`${ratio(t.sales_points, t.target_points).toFixed(2)}%`} tone={ratioTone(ratio(t.sales_points, t.target_points))} hint={`${num(t.sales_points)} of ${num(t.target_points)}`} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <AchievementDonut title="Current Quarter Achievement" subtitle={`${shortMonth(qFrom)}–${shortMonth(qTo)} ${year} · ${who}`} sales={qTotals.sales_value} target={qTotals.target_value} asOf={loadedAt} />
        <AchievementDonut title="YTD Achievement" subtitle={`Jan–Dec ${year} · ${who}`} sales={ytdTotals.sales_value} target={ytdTotals.target_value} asOf={loadedAt} />
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <div className="border-b px-3 py-2 text-sm font-bold">Sales Report · {periodText}</div>
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-right">
              <th className="px-3 py-2 text-left font-semibold">Product code</th>
              <th className="px-3 py-2 text-left font-semibold">Product name</th>
              <th className="px-2 py-2 font-semibold">Sales units</th>
              <th className="px-2 py-2 font-semibold">Sales value</th>
              <th className="px-2 py-2 font-semibold">Target unit</th>
              <th className="px-2 py-2 font-semibold">Target value</th>
              <th className="px-2 py-2 font-semibold">Ratio</th>
              <th className="px-2 py-2 font-semibold">Sales points</th>
              <th className="px-2 py-2 font-semibold">Target points</th>
              <th className="px-3 py-2 font-semibold">Ratio</th>
            </tr>
          </thead>
          <tbody>
            {byProduct.map((p) => {
              const rv = ratio(p.sales_value, p.target_value);
              const rp = ratio(p.sales_points, p.target_points);
              return (
                <tr key={p.code + p.name} className="border-t text-right">
                  <td className="px-3 py-1.5 text-left font-mono text-[11px] text-muted-foreground">{p.code}</td>
                  <td className="px-3 py-1.5 text-left font-semibold">{p.name}</td>
                  <td className="px-2 py-1.5">{num(p.sales_units, 2)}</td>
                  <td className="px-2 py-1.5">{num(p.sales_value, 2)}</td>
                  <td className="px-2 py-1.5">{num(p.target_units, 2)}</td>
                  <td className="px-2 py-1.5">{num(p.target_value, 2)}</td>
                  <td className={`px-2 py-1.5 font-bold ${ratioTone(rv)}`}>{rv.toFixed(2)}</td>
                  <td className="px-2 py-1.5">{num(p.sales_points, 2)}</td>
                  <td className="px-2 py-1.5">{num(p.target_points, 2)}</td>
                  <td className={`px-3 py-1.5 font-bold ${ratioTone(rp)}`}>{p.target_points ? rp.toFixed(2) : "—"}</td>
                </tr>
              );
            })}
            {byProduct.length > 0 && (
              <tr className="border-t bg-muted/30 text-right font-black">
                <td className="px-3 py-2 text-left" colSpan={2}>
                  Total
                </td>
                <td className="px-2 py-2">{num(t.sales_units, 2)}</td>
                <td className="px-2 py-2">{num(t.sales_value, 2)}</td>
                <td className="px-2 py-2">{num(t.target_units, 2)}</td>
                <td className="px-2 py-2">{num(t.target_value, 2)}</td>
                <td className={`px-2 py-2 ${ratioTone(ratio(t.sales_value, t.target_value))}`}>{ratio(t.sales_value, t.target_value).toFixed(2)}</td>
                <td className="px-2 py-2">{num(t.sales_points, 2)}</td>
                <td className="px-2 py-2">{num(t.target_points, 2)}</td>
                <td className={`px-3 py-2 ${ratioTone(ratio(t.sales_points, t.target_points))}`}>{t.target_points ? ratio(t.sales_points, t.target_points).toFixed(2) : "—"}</td>
              </tr>
            )}
            {byProduct.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">
                  {loading ? "Loading…" : canImport ? "No sales for this period. Use Import sales to upload the monthly sales sheet." : "No sales for this period yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!isRep && byRep.length > 0 && (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <div className="border-b px-3 py-2 text-sm font-bold">By rep · {periodText}</div>
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr className="text-right">
                <th className="px-3 py-2 text-left font-semibold">Rep</th>
                <th className="px-2 py-2 font-semibold">Sales value</th>
                <th className="px-2 py-2 font-semibold">Target value</th>
                <th className="px-2 py-2 font-semibold">Achievement</th>
                <th className="px-3 py-2 font-semibold">Points achievement</th>
              </tr>
            </thead>
            <tbody>
              {byRep.map((r) => (
                <tr key={r.id} className={`cursor-pointer border-t text-right hover:bg-muted/30 ${repFilter === r.id ? "bg-primary/5" : ""}`} onClick={() => setRepFilter(repFilter === r.id ? "all" : r.id)}>
                  <td className="px-3 py-1.5 text-left font-semibold">{r.name}</td>
                  <td className="px-2 py-1.5">{num(r.sales_value)}</td>
                  <td className="px-2 py-1.5">{num(r.target_value)}</td>
                  <td className={`px-2 py-1.5 font-bold ${ratioTone(ratio(r.sales_value, r.target_value))}`}>{ratio(r.sales_value, r.target_value).toFixed(2)}%</td>
                  <td className={`px-3 py-1.5 font-bold ${ratioTone(ratio(r.sales_points, r.target_points))}`}>{r.target_points ? `${ratio(r.sales_points, r.target_points).toFixed(2)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canImport && <ImportDialog open={importOpen} onOpenChange={setImportOpen} staff={staff} defaultMonth={month} onDone={() => void load()} />}
    </div>
  );
}

function Card({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-2xl font-black tracking-tight ${tone || ""}`}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function ImportDialog({ open, onOpenChange, staff, defaultMonth, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; staff: StaffLite[]; defaultMonth: string; onDone: () => void }) {
  const [month, setMonth] = useState(defaultMonth.slice(0, 7));
  const [rep, setRep] = useState("");
  const [parsed, setParsed] = useState<Awaited<ReturnType<typeof parseSalesFile>> | null>(null);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setMonth(defaultMonth.slice(0, 7));
      setParsed(null);
      setFileName("");
      setRep("");
    }
  }, [open, defaultMonth]);

  const reps = staff.filter((s) => s.active && s.role === "Medical Rep").sort((a, b) => a.display_name.localeCompare(b.display_name));
  const needRep = parsed && !parsed.hasRepColumn;
  const t = parsed ? totals(parsed.rows as unknown as SalesTotals[]) : null;

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      setParsed(await parseSalesFile(f));
      setFileName(f.name);
    } catch (e: any) {
      toast.error(e?.message || "Could not read the file");
    }
  };

  const run = async () => {
    if (!parsed) return;
    if (needRep && !rep) return toast.error("Choose the rep of this sheet");
    setBusy(true);
    try {
      const rows = parsed.rows.map((r) => (needRep ? { ...r, rep_id: rep } : r));
      const n = await salesService.import(`${month}-01`, rows);
      toast.success(`${n} sales rows imported`);
      onDone();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import sales</DialogTitle>
          <DialogDescription>
            Upload the monthly Sales Report (Excel). Add a <b>Rep email</b> column to load all reps at once, or choose the rep for a one-rep sheet. Importing a rep&apos;s month again replaces it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Month</Label>
              <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">File</Label>
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-background px-2 text-xs font-semibold hover:bg-muted">
                <FileSpreadsheet className="size-4 text-emerald-700" />
                <span className="truncate">{fileName || "Choose Excel file"}</span>
                <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
              </label>
            </div>
          </div>
          {needRep && (
            <div className="space-y-1">
              <Label className="text-xs">Rep of this sheet</Label>
              <select value={rep} onChange={(e) => setRep(e.target.value)} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                <option value="">Choose…</option>
                {reps.map((r) => (
                  <option key={r.user_id} value={r.user_id}>
                    {r.display_name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {parsed && t && (
            <div className="rounded-lg border bg-muted/30 p-3 text-xs">
              <b>{parsed.rows.length}</b> product rows{parsed.hasRepColumn ? ` · ${new Set(parsed.rows.map((r) => String(r.rep_email || "").toLowerCase())).size} reps` : ""} · sales {num(t.sales_value)} · target {num(t.target_value)} ·
              achievement {ratio(t.sales_value, t.target_value).toFixed(2)}%
            </div>
          )}
          <button type="button" onClick={downloadSalesTemplate} className="text-xs font-semibold text-primary underline cursor-pointer">
            Download a template
          </button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!parsed || busy} onClick={() => void run()} className="font-bold">
            {busy ? "Importing…" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
