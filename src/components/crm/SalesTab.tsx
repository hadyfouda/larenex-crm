import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, RefreshCw, Target, TrendingUp, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { todayCairo } from "@/lib/weekly-plan.service";
import type { Line, Product, StaffLite } from "@/lib/crm.types";
import {
  downloadSalesTemplate,
  downloadTargetsTemplate,
  groupLines,
  parseSalesFile,
  parseTargetsFile,
  quarterNo,
  quarterOf,
  ratio,
  repProducts,
  salesService,
  totals,
  type SalesLine,
  type SalesTarget,
  type SalesTotals,
} from "@/lib/sales.service";
import { AchievementDonut } from "./AchievementDonut";

interface Props {
  userId: string;
  role: string;
  staff: StaffLite[];
  products: Product[];
  lines: Line[];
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

/** Sales vs. target units per product, for the rep (own) or the manager (team). */
export function SalesTab({ userId, role, staff, products, lines, canImport }: Props) {
  const thisMonth = `${todayCairo().slice(0, 7)}-01`;
  const [month, setMonth] = useState(thisMonth);
  const [period, setPeriod] = useState<Period>("month");
  const [repFilter, setRepFilter] = useState<string>("all");
  const [rows, setRows] = useState<SalesLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [importOpen, setImportOpen] = useState(false);
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [loadedAt, setLoadedAt] = useState(new Date());

  const year = month.slice(0, 4);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await salesService.lines(Number(year), products));
      setLoadedAt(new Date());
    } catch (e: any) {
      toast.error(e?.message || "Could not load sales");
    } finally {
      setLoading(false);
    }
  }, [year, products]);
  useEffect(() => {
    void load();
  }, [load]);

  const isRep = role === "Medical Rep";
  const names = useMemo(() => new Map(staff.map((s) => [s.user_id, s.display_name])), [staff]);
  const repIds = useMemo(() => Array.from(new Set(rows.map((r) => r.rep_id))), [rows]);
  const scoped = useMemo(() => rows.filter((r) => (isRep ? r.rep_id === userId : repFilter === "all" || r.rep_id === repFilter)), [rows, isRep, userId, repFilter]);

  const [qFrom, qTo] = quarterOf(month);
  const range: [string, string] = period === "month" ? [month, month] : period === "quarter" ? [qFrom, qTo] : [`${year}-01-01`, month];
  const inRange = (r: SalesLine, [a, b]: [string, string]) => r.month >= a && r.month <= b;
  const [rangeFrom, rangeTo] = range;
  const periodRows = useMemo(() => scoped.filter((r) => r.month >= rangeFrom && r.month <= rangeTo), [scoped, rangeFrom, rangeTo]);
  const t = totals(periodRows);
  const qTotals = totals(scoped.filter((r) => inRange(r, [qFrom, qTo])));
  const ytdTotals = totals(scoped.filter((r) => inRange(r, [`${year}-01-01`, `${year}-12-01`])));

  const byProduct = useMemo(
    () => [...groupLines(periodRows, (l) => l.key).values()].filter((p) => p.sales_units || p.target_units).sort((a, b) => b.target_units - a.target_units || b.sales_units - a.sales_units),
    [periodRows],
  );

  const byRep = useMemo(() => {
    const g = groupLines(rows.filter((x) => inRange(x, range)), (l) => l.rep_id);
    return [...g.entries()].map(([id, v]) => ({ ...v, id, name: names.get(id) || "Rep" })).sort((a, b) => ratio(b.sales_units, b.target_units) - ratio(a.sales_units, a.target_units));
  }, [rows, range[0], range[1], names]); // eslint-disable-line react-hooks/exhaustive-deps

  const periodText = period === "month" ? monthLabel(month) : period === "quarter" ? `Q${quarterNo(month)} ${year} (${shortMonth(qFrom)}–${shortMonth(qTo)})` : `Jan–${shortMonth(month)} ${year}`;
  const who = isRep ? "All your products" : repFilter === "all" ? "Your team" : names.get(repFilter) || "Rep";

  const exportExcel = () => {
    const data = byProduct.map((p) => ({
      "Product code": p.code,
      "Product name": p.name,
      "Target units": Number(p.target_units.toFixed(2)),
      "Sales units": Number(p.sales_units.toFixed(2)),
      Ratio: Number(ratio(p.sales_units, p.target_units).toFixed(2)),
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
            <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={() => setTargetsOpen(true)}>
              <Target className="size-3.5" /> Targets
            </Button>
          )}
          {canImport && (
            <Button size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={() => setImportOpen(true)}>
              <Upload className="size-3.5" /> Import sales
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card label="Target units" value={num(t.target_units)} hint={period === "month" ? "A third of the quarter's target" : undefined} />
        <Card label="Sales units" value={num(t.sales_units)} />
        <Card label="Achievement" value={`${ratio(t.sales_units, t.target_units).toFixed(2)}%`} tone={ratioTone(ratio(t.sales_units, t.target_units))} hint={t.target_units ? undefined : "No target for this period"} />
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <AchievementDonut title="Current Quarter Achievement" subtitle={`Q${quarterNo(month)} ${year} · ${who}`} sales={qTotals.sales_units} target={qTotals.target_units} asOf={loadedAt} />
        <AchievementDonut title="YTD Achievement" subtitle={`Jan–Dec ${year} · ${who}`} sales={ytdTotals.sales_units} target={ytdTotals.target_units} asOf={loadedAt} />
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <div className="border-b px-3 py-2 text-sm font-bold">Sales Report · {periodText}</div>
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-right">
              <th className="px-3 py-2 text-left font-semibold">Product code</th>
              <th className="px-3 py-2 text-left font-semibold">Product name</th>
              <th className="px-3 py-2 font-semibold">Target units</th>
              <th className="px-3 py-2 font-semibold">Sales units</th>
              <th className="px-3 py-2 font-semibold">Ratio</th>
            </tr>
          </thead>
          <tbody>
            {byProduct.map((p) => {
              const r = ratio(p.sales_units, p.target_units);
              return (
                <tr key={p.code + p.name} className="border-t text-right">
                  <td className="px-3 py-1.5 text-left font-mono text-[11px] text-muted-foreground">{p.code}</td>
                  <td className="px-3 py-1.5 text-left font-semibold">{p.name}</td>
                  <td className="px-3 py-1.5">{num(p.target_units, 2)}</td>
                  <td className="px-3 py-1.5">{num(p.sales_units, 2)}</td>
                  <td className={`px-3 py-1.5 font-bold ${ratioTone(r)}`}>{p.target_units ? `${r.toFixed(2)}%` : "—"}</td>
                </tr>
              );
            })}
            {byProduct.length > 0 && (
              <tr className="border-t bg-muted/30 text-right font-black">
                <td className="px-3 py-2 text-left" colSpan={2}>
                  Total
                </td>
                <td className="px-3 py-2">{num(t.target_units, 2)}</td>
                <td className="px-3 py-2">{num(t.sales_units, 2)}</td>
                <td className={`px-3 py-2 ${ratioTone(ratio(t.sales_units, t.target_units))}`}>{t.target_units ? `${ratio(t.sales_units, t.target_units).toFixed(2)}%` : "—"}</td>
              </tr>
            )}
            {byProduct.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-10 text-center text-muted-foreground">
                  {loading ? "Loading…" : canImport ? "No sales or targets for this period. Set the quarter's Targets, then Import sales each month." : "No sales for this period yet."}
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
                <th className="px-3 py-2 font-semibold">Target units</th>
                <th className="px-3 py-2 font-semibold">Sales units</th>
                <th className="px-3 py-2 font-semibold">Ratio</th>
              </tr>
            </thead>
            <tbody>
              {byRep.map((r) => (
                <tr key={r.id} className={`cursor-pointer border-t text-right hover:bg-muted/30 ${repFilter === r.id ? "bg-primary/5" : ""}`} onClick={() => setRepFilter(repFilter === r.id ? "all" : r.id)}>
                  <td className="px-3 py-1.5 text-left font-semibold">{r.name}</td>
                  <td className="px-3 py-1.5">{num(r.target_units)}</td>
                  <td className="px-3 py-1.5">{num(r.sales_units)}</td>
                  <td className={`px-3 py-1.5 font-bold ${ratioTone(ratio(r.sales_units, r.target_units))}`}>{r.target_units ? `${ratio(r.sales_units, r.target_units).toFixed(2)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canImport && <ImportDialog open={importOpen} onOpenChange={setImportOpen} staff={staff} defaultMonth={month} onDone={() => void load()} />}
      {canImport && <TargetsDialog open={targetsOpen} onOpenChange={setTargetsOpen} staff={staff} products={products} lines={lines} defaultMonth={month} onDone={() => void load()} />}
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
            Upload the monthly Sales Report (Excel) with <b>Sales units</b> per product. Add a <b>Rep email</b> column to load all reps at once, or choose the rep for a one-rep sheet. Importing a rep&apos;s month again replaces it. Targets come from <b>Targets</b> (per quarter).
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
              <b>{parsed.rows.length}</b> product rows{parsed.hasRepColumn ? ` · ${new Set(parsed.rows.map((r) => String(r.rep_email || "").toLowerCase())).size} reps` : ""} · {num(t.sales_units, 2)} sales units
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

function TargetsDialog({
  open,
  onOpenChange,
  staff,
  products,
  lines,
  defaultMonth,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  staff: StaffLite[];
  products: Product[];
  lines: Line[];
  defaultMonth: string;
  onDone: () => void;
}) {
  const [year, setYear] = useState(Number(defaultMonth.slice(0, 4)));
  const [quarter, setQuarter] = useState(quarterNo(defaultMonth));
  const activeLines = lines.filter((l) => l.active);
  const [lineId, setLineId] = useState("");
  const [saved, setSaved] = useState<Map<string, number>>(new Map());
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setYear(Number(defaultMonth.slice(0, 4)));
    setQuarter(quarterNo(defaultMonth));
    setLineId((cur) => cur || (activeLines.find((l) => staff.some((s) => s.active && s.role === "Medical Rep" && s.line === l.name)) || activeLines[0])?.id || "");
  }, [open, defaultMonth]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadTargets = useCallback(async () => {
    try {
      const all: SalesTarget[] = await salesService.targets(year);
      setSaved(new Map(all.filter((t) => t.quarter === quarter).map((t) => [`${t.rep_id}|${t.product_id}`, t.target_units])));
      setEdits({});
    } catch (e: any) {
      toast.error(e?.message || "Could not load targets");
    }
  }, [year, quarter]);
  useEffect(() => {
    if (open) void loadTargets();
  }, [open, loadTargets]);

  const line = activeLines.find((l) => l.id === lineId);
  const allReps = staff.filter((s) => s.active && s.role === "Medical Rep").sort((a, b) => a.display_name.localeCompare(b.display_name));
  const reps = line ? allReps.filter((r) => r.line === line.name) : activeLines.length ? allReps.filter((r) => !r.line || !activeLines.some((l) => l.name === r.line)) : allReps;
  const cols = line ? products.filter((p) => !p.is_competitor && !p.is_gift && p.active && p.line_id === line.id) : repProducts(undefined, products, lines);
  const cell = (rep: string, prod: string) => edits[`${rep}|${prod}`] ?? (saved.has(`${rep}|${prod}`) ? String(saved.get(`${rep}|${prod}`)) : "");
  const changed = Object.entries(edits).filter(([k, v]) => v.trim() !== (saved.has(k) ? String(saved.get(k)) : ""));
  const invalid = changed.some(([, v]) => v.trim() !== "" && !(Number(v) >= 0));

  const save = async () => {
    if (!changed.length) return;
    setBusy(true);
    try {
      const rows = changed.map(([k, v]) => {
        const [rep_id, product_id] = k.split("|");
        return { rep_id, product_id, target_units: v.trim() === "" ? 0 : Number(v) };
      });
      const n = await salesService.saveTargets(year, quarter, rows);
      toast.success(`${n} targets saved for Q${quarter} ${year}`);
      await loadTargets();
      onDone();
    } catch (e: any) {
      toast.error(e?.message || "Could not save targets");
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      const rows = await parseTargetsFile(f);
      const n = await salesService.saveTargets(year, quarter, rows);
      toast.success(`${n} targets imported for Q${quarter} ${year}`);
      await loadTargets();
      onDone();
    } catch (e: any) {
      toast.error(e?.message || "Import failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Sales targets</DialogTitle>
          <DialogDescription>Target units for each rep and product in the quarter. Each rep gets the products of their line. Months show a third of the quarter&apos;s target.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="block text-xs">Year</Label>
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2 text-sm">
              {[year - 1, year, year + 1].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="block text-xs">Quarter</Label>
            <div className="flex rounded-lg border p-0.5 text-xs font-bold">
              {[1, 2, 3, 4].map((q) => (
                <button key={q} type="button" onClick={() => setQuarter(q)} className={`rounded-md px-3 py-1.5 cursor-pointer ${quarter === q ? "bg-primary text-primary-foreground" : "text-primary"}`}>
                  Q{q}
                </button>
              ))}
            </div>
          </div>
          {activeLines.length > 0 && (
            <div className="space-y-1">
              <Label className="block text-xs">Line</Label>
              <select value={lineId} onChange={(e) => setLineId(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
                {activeLines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
                <option value="">Reps without a line</option>
              </select>
            </div>
          )}
        </div>
        <div className="max-h-[50vh] overflow-auto rounded-lg border">
          {reps.length === 0 || cols.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted-foreground">
              {reps.length === 0 ? "No active reps here. Set each rep's line in Users & Hierarchy." : "No products in this line yet. Add them in Setup > Products."}
            </div>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Rep</th>
                  {cols.map((p) => (
                    <th key={p.id} className="min-w-28 px-2 py-2 text-right font-semibold">
                      {p.name}
                      {p.code && <div className="font-mono text-[10px] font-normal">{p.code}</div>}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody>
                {reps.map((r) => (
                  <tr key={r.user_id} className="border-t">
                    <td className="px-3 py-1.5 font-semibold">{r.display_name}</td>
                    {cols.map((p) => {
                      const k = `${r.user_id}|${p.id}`;
                      return (
                        <td key={p.id} className="px-1 py-1">
                          <input
                            type="number"
                            min={0}
                            inputMode="decimal"
                            value={cell(r.user_id, p.id)}
                            onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value }))}
                            className={`h-8 w-full rounded-md border bg-background px-2 text-right text-xs ${k in edits ? "border-primary ring-1 ring-primary/30" : ""}`}
                            placeholder="0"
                          />
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-right font-bold">{num(cols.reduce((sum, p) => sum + (Number(cell(r.user_id, p.id)) || 0), 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button type="button" className="font-semibold text-primary underline cursor-pointer" onClick={() => downloadTargetsTemplate(reps, products, lines, `Q${quarter}-${year}`, saved)}>
            Download this sheet
          </button>
          <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-primary underline">
            <FileSpreadsheet className="size-3.5" /> Import targets from Excel
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" disabled={busy} onChange={(e) => void importFile(e.target.files?.[0])} />
          </label>
          <span className="text-muted-foreground">Columns: Rep email, Product code or Product name, Target units.</span>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button disabled={busy || !changed.length || invalid} onClick={() => void save()} className="font-bold">
            {busy ? "Saving…" : changed.length ? `Save ${changed.length} change${changed.length > 1 ? "s" : ""}` : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
