// Larenex: rep sales vs. target (imported monthly by the Admin).
import type * as XLSX from "xlsx";
import { loadXlsx } from "./xlsx";
import { need } from "./supabase";
import { fetchAll } from "./fetch-all";
import type { Line, Product, StaffLite } from "./crm.types";

export interface SalesRow {
  id: string;
  rep_id: string;
  month: string;
  product_code: string | null;
  product_name: string;
  sales_units: number;
  sales_value: number;
  target_units: number;
  target_value: number;
  sales_points: number;
  target_points: number;
  imported_by_name: string | null;
  imported_at: string;
}

/** Target units for one rep, product and quarter (set by the Admin). */
export interface SalesTarget {
  rep_id: string;
  product_id: string;
  year: number;
  quarter: number;
  target_units: number;
}

/** What the Sales screens show: units only. */
export interface SalesTotals {
  sales_units: number;
  target_units: number;
}

/** One rep, month and product: sales from the import, target from the quarterly targets (or the file). */
export interface SalesLine extends SalesTotals {
  rep_id: string;
  month: string;
  key: string;
  code: string;
  name: string;
}

export const ratio = (a: number, b: number) => (b ? (a / b) * 100 : 0);

const n = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

export function totals(rows: SalesTotals[]): SalesTotals {
  const t: SalesTotals = { sales_units: 0, target_units: 0 };
  for (const r of rows) {
    t.sales_units += n(r.sales_units);
    t.target_units += n(r.target_units);
  }
  return t;
}

export const quarterNo = (month: string) => Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1;
const mm = (x: number) => String(x).padStart(2, "0");

/**
 * Join imported sales with the quarterly targets. A quarter's target is spread evenly over its 3 months.
 * Where the Admin set no target for that rep, product and quarter, the target in the imported file is used.
 */
export function buildSalesLines(sales: SalesRow[], targets: SalesTarget[], products: Product[]): SalesLine[] {
  const own = products.filter((p) => !p.is_competitor);
  const byId = new Map(own.map((p) => [p.id, p]));
  const byCode = new Map(own.filter((p) => p.code?.trim()).map((p) => [p.code!.trim().toLowerCase(), p]));
  const byName = new Map(own.map((p) => [p.name.trim().toLowerCase(), p]));
  const hasTarget = new Set(targets.map((t) => `${t.rep_id}|${t.product_id}|${t.year}|${t.quarter}`));
  const out: SalesLine[] = [];
  for (const r of sales) {
    const p = (r.product_code && byCode.get(r.product_code.trim().toLowerCase())) || byName.get(r.product_name.trim().toLowerCase());
    const set = p && hasTarget.has(`${r.rep_id}|${p.id}|${Number(r.month.slice(0, 4))}|${quarterNo(r.month)}`);
    out.push({
      rep_id: r.rep_id,
      month: r.month,
      key: p ? p.id : (r.product_code || r.product_name).trim().toLowerCase(),
      code: p?.code || r.product_code || "",
      name: p?.name || r.product_name,
      sales_units: n(r.sales_units),
      target_units: set ? 0 : n(r.target_units),
    });
  }
  for (const t of targets) {
    const p = byId.get(t.product_id);
    for (let i = 0; i < 3; i++)
      out.push({
        rep_id: t.rep_id,
        month: `${t.year}-${mm((t.quarter - 1) * 3 + 1 + i)}-01`,
        key: t.product_id,
        code: p?.code || "",
        name: p?.name || "Product",
        sales_units: 0,
        target_units: n(t.target_units) / 3,
      });
  }
  return out;
}

/** Sum lines per product (or any key), keeping code and name. */
export function groupLines<K extends string>(lines: SalesLine[], keyOf: (l: SalesLine) => K): Map<K, SalesTotals & { code: string; name: string }> {
  const m = new Map<K, SalesTotals & { code: string; name: string }>();
  for (const l of lines) {
    const k = keyOf(l);
    const cur = m.get(k) || { code: l.code, name: l.name, sales_units: 0, target_units: 0 };
    cur.sales_units += l.sales_units;
    cur.target_units += l.target_units;
    if (!cur.code && l.code) cur.code = l.code;
    m.set(k, cur);
  }
  return m;
}

/** Products a rep sells: own, not gifts, active, in the rep's line (all own products when the rep or the company has no lines). */
export function repProducts(rep: Pick<StaffLite, "line"> | undefined, products: Product[], lines: Line[]): Product[] {
  const own = products.filter((p) => !p.is_competitor && !p.is_gift && p.active);
  const line = rep?.line ? lines.find((l) => l.name === rep.line) : undefined;
  if (!line) return own;
  return own.filter((p) => p.line_id === line.id);
}

/** Calendar quarter of a YYYY-MM-01 month: [first month, last month]. */
export function quarterOf(month: string): [string, string] {
  const y = month.slice(0, 4);
  const m = Number(month.slice(5, 7));
  const q0 = Math.floor((m - 1) / 3) * 3 + 1;
  const mm = (n: number) => String(n).padStart(2, "0");
  return [`${y}-${mm(q0)}-01`, `${y}-${mm(q0 + 2)}-01`];
}

export const salesService = {
  /** Active sales rows the signed-in person may see, months from..to (YYYY-MM-01, inclusive). */
  async list(from: string, to: string): Promise<SalesRow[]> {
    const { data, error } = await fetchAll((f, t) =>
      need()
        .from("lx_sales")
        .select("id, rep_id, month, product_code, product_name, sales_units, sales_value, target_units, target_value, sales_points, target_points, imported_by_name, imported_at")
        .eq("active", true)
        .gte("month", from)
        .lte("month", to)
        .order("id")
        .range(f, t)
    );
    if (error) throw new Error(error.message);
    return ((data as SalesRow[]) || []).map((r) => ({
      ...r,
      sales_units: Number(r.sales_units),
      sales_value: Number(r.sales_value),
      target_units: Number(r.target_units),
      target_value: Number(r.target_value),
      sales_points: Number(r.sales_points),
      target_points: Number(r.target_points),
    }));
  },
  async targets(year: number): Promise<SalesTarget[]> {
    const { data, error } = await fetchAll((f, t) =>
      need().from("lx_sales_targets").select("rep_id, product_id, year, quarter, target_units").eq("year", year).order("id").range(f, t)
    );
    if (error) throw new Error(error.message);
    return ((data as SalesTarget[]) || []).map((t) => ({ ...t, target_units: Number(t.target_units) }));
  },
  async saveTargets(year: number, quarter: number, rows: Record<string, unknown>[]): Promise<number> {
    const { data, error } = await need().rpc("lx_sales_targets_save", { p_year: year, p_quarter: quarter, p_rows: rows });
    if (error) throw new Error(error.message);
    return Number(data) || 0;
  },
  /** Sales lines (sales + targets) for a whole year. */
  async lines(year: number, products: Product[]): Promise<SalesLine[]> {
    const [s, t] = await Promise.all([this.list(`${year}-01-01`, `${year}-12-01`), this.targets(year)]);
    return buildSalesLines(s, t, products);
  },
  async import(month: string, rows: Record<string, unknown>[]): Promise<number> {
    const { data, error } = await need().rpc("lx_sales_import", { p_month: month, p_rows: rows });
    if (error) throw new Error(error.message);
    return Number(data) || 0;
  },
};

// ---------------------------------------------------------------- Excel

const HEADERS: Record<string, string[]> = {
  rep_email: ["rep email", "email", "mr email", "rep mail", "employee email"],
  month: ["month", "date", "period"],
  product_code: ["product code", "code", "item code"],
  product_name: ["product name", "product", "item", "item name"],
  sales_units: ["sales units", "sales unit", "units", "actual units"],
  sales_value: ["sales value", "value", "actual value"],
  target_units: ["target unit", "target units"],
  target_value: ["target value"],
  sales_points: ["sales points", "sales point"],
  target_points: ["target points", "target point"],
};

const norm = (v: unknown) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function sheetHasHeader(XLSX: typeof import("xlsx"), wb: XLSX.WorkBook): boolean {
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" });
  return grid.some((r) => r.some((c) => HEADERS.product_name.includes(norm(c))));
}

/** Some report exporters write tags like "<t >" that the Excel reader skips: tidy the XML and read again. */
function repairXlsx(XLSX: typeof import("xlsx"), buf: Uint8Array): Uint8Array {
  const CFB = (XLSX as any).CFB;
  const z = CFB.read(buf, { type: "array" });
  for (const f of z.FileIndex) {
    if (f.type === 2 && /\.xml$/i.test(f.name) && f.content) {
      const txt = new TextDecoder().decode(f.content);
      const fixed = txt.replace(/<([A-Za-z:]+)\s+>/g, "<$1>").replace(/<([A-Za-z:]+)\s{2,}/g, "<$1 ");
      if (fixed !== txt) {
        f.content = new TextEncoder().encode(fixed);
        f.size = f.content.length;
      }
    }
  }
  return CFB.write(z, { fileType: "zip", type: "array" });
}

/** Read a sales sheet (the "Sales Report" layout, optionally with Rep email / Month columns). */
export async function parseSalesFile(file: File): Promise<{ rows: Record<string, unknown>[]; hasRepColumn: boolean; hasMonthColumn: boolean }> {
  const XLSX = await loadXlsx();
  const buf = new Uint8Array(await file.arrayBuffer());
  let wb = XLSX.read(buf, { type: "array", cellDates: true });
  if (!sheetHasHeader(XLSX, wb) && buf[0] === 0x50 && buf[1] === 0x4b) wb = XLSX.read(repairXlsx(XLSX, buf), { type: "array", cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
  const headerAt = grid.findIndex((r) => r.some((c) => HEADERS.product_name.includes(norm(c))));
  if (headerAt < 0) throw new Error('No "Product name" column found');
  const header = grid[headerAt].map(norm);
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(HEADERS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  // "Ratio" columns are calculated, never imported
  const rows: Record<string, unknown>[] = [];
  for (const r of grid.slice(headerAt + 1)) {
    const name = String(r[col.product_name] ?? "").trim();
    if (!name || norm(name) === "total" || norm(name) === "grand total") continue;
    const o: Record<string, unknown> = {};
    for (const [key, i] of Object.entries(col)) {
      let v = r[i];
      if (key === "month" && v instanceof Date) v = v.toISOString().slice(0, 10);
      if (typeof v === "string") v = v.trim();
      o[key] = v;
    }
    rows.push(o);
  }
  return { rows, hasRepColumn: "rep_email" in col, hasMonthColumn: "month" in col };
}

export async function downloadSalesTemplate() {
  const data = [
    ["Rep email", "Product code", "Product name", "Sales units"],
    ["rep@company.com", "OFP-CD-0284", "Product A 5 Carts", 492.48],
  ];
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "Sales");
  XLSX.writeFile(wb, "larenex-sales-template.xlsx");
}

// ---------------------------------------------------------------- targets Excel

const T_HEADERS: Record<string, string[]> = {
  rep_email: ["rep email", "email", "mr email", "employee email"],
  product_code: ["product code", "code", "item code"],
  product_name: ["product name", "product", "item", "item name"],
  target_units: ["target units", "target unit", "target", "units", "quarter target"],
};

/** Read a targets sheet: Rep email, Product code / Product name, Target units. */
export async function parseTargetsFile(file: File): Promise<Record<string, unknown>[]> {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: "array" });
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: "" });
  const headerAt = grid.findIndex((r) => r.some((c) => T_HEADERS.rep_email.includes(norm(c))));
  if (headerAt < 0) throw new Error('No "Rep email" column found');
  const header = grid[headerAt].map(norm);
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(T_HEADERS)) {
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  if (!("target_units" in col)) throw new Error('No "Target units" column found');
  if (!("product_code" in col) && !("product_name" in col)) throw new Error('No "Product code" or "Product name" column found');
  const rows: Record<string, unknown>[] = [];
  for (const r of grid.slice(headerAt + 1)) {
    if (!String(r[col.rep_email] ?? "").trim()) continue;
    const o: Record<string, unknown> = {};
    for (const [key, i] of Object.entries(col)) o[key] = typeof r[i] === "string" ? String(r[i]).trim() : r[i];
    rows.push(o);
  }
  if (!rows.length) throw new Error("The file has no target rows");
  return rows;
}

/** A targets sheet to fill in: every rep with the products of their line. */
export async function downloadTargetsTemplate(reps: (StaffLite & { email?: string })[], products: Product[], lines: Line[], label: string, current: Map<string, number>) {
  const data: (string | number)[][] = [["Rep name", "Rep email", "Line", "Product code", "Product name", "Target units"]];
  for (const r of reps)
    for (const p of repProducts(r, products, lines)) data.push([r.display_name, r.email || "", r.line || "", p.code || "", p.name, current.get(`${r.user_id}|${p.id}`) ?? ""]);
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "Targets");
  XLSX.writeFile(wb, `larenex-targets-${label}.xlsx`);
}
