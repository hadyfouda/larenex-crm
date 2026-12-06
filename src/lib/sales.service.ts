// Larenex: rep sales vs. target (imported monthly by the Admin).
import * as XLSX from "xlsx";
import { need } from "./supabase";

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

export interface SalesTotals {
  sales_units: number;
  sales_value: number;
  target_units: number;
  target_value: number;
  sales_points: number;
  target_points: number;
}

export const ratio = (a: number, b: number) => (b ? (a / b) * 100 : 0);

const n = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

export function totals(rows: SalesTotals[]): SalesTotals {
  const t: SalesTotals = { sales_units: 0, sales_value: 0, target_units: 0, target_value: 0, sales_points: 0, target_points: 0 };
  for (const r of rows) {
    t.sales_units += n(r.sales_units);
    t.sales_value += n(r.sales_value);
    t.target_units += n(r.target_units);
    t.target_value += n(r.target_value);
    t.sales_points += n(r.sales_points);
    t.target_points += n(r.target_points);
  }
  return t;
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
    const { data, error } = await need()
      .from("lx_sales")
      .select("id, rep_id, month, product_code, product_name, sales_units, sales_value, target_units, target_value, sales_points, target_points, imported_by_name, imported_at")
      .eq("active", true)
      .gte("month", from)
      .lte("month", to)
      .limit(20000);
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

function sheetHasHeader(wb: XLSX.WorkBook): boolean {
  const ws = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" });
  return grid.some((r) => r.some((c) => HEADERS.product_name.includes(norm(c))));
}

/** Some report exporters write tags like "<t >" that the Excel reader skips: tidy the XML and read again. */
function repairXlsx(buf: Uint8Array): Uint8Array {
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
  const buf = new Uint8Array(await file.arrayBuffer());
  let wb = XLSX.read(buf, { type: "array", cellDates: true });
  if (!sheetHasHeader(wb) && buf[0] === 0x50 && buf[1] === 0x4b) wb = XLSX.read(repairXlsx(buf), { type: "array", cellDates: true });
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

export function downloadSalesTemplate() {
  const data = [
    ["Rep email", "Product code", "Product name", "Sales units", "Sales value", "Target Unit", "Target value", "Sales points", "Target points"],
    ["rep@company.com", "OFP-CD-0284", "Product A 5 Carts", 492.48, 114317.66, 244, 56639.22, 228635.31, 113278.44],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "Sales");
  XLSX.writeFile(wb, "larenex-sales-template.xlsx");
}
