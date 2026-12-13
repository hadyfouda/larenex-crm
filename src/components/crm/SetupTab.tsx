import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Briefcase, Building2, ClipboardCheck, Layers, LifeBuoy, MapPinned, Pencil, Pill, Plus, Trash2, Upload } from "lucide-react";
import { loadXlsx } from "@/lib/xlsx";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { setupService } from "@/lib/crm.service";
import { LogoPicker } from "./LogoPicker";
import type { Brick, Line, Product } from "@/lib/crm.types";

interface Props {
  companyId: string;
  bricks: Brick[];
  products: Product[];
  lines: Line[];
  companyName: string;
  companyLogo?: string | null;
  adminFieldWork: boolean;
  minVisitProducts: number;
  onChanged: () => void;
}

type ProductDraft = Omit<Product, "id"> & { id?: string };

/** Admin setup: company name, products (ours and competitors) and territories (bricks). */
export function SetupTab({ companyId, bricks, products, lines, companyName, companyLogo = null, adminFieldWork, minVisitProducts, onChanged }: Props) {
  const [supportLog, setSupportLog] = useState<Awaited<ReturnType<typeof setupService.supportLog>>>([]);
  useEffect(() => {
    void setupService.supportLog(companyId).then(setSupportLog).catch(() => setSupportLog([]));
  }, [companyId]);
  const [company, setCompany] = useState(companyName);
  const [minProducts, setMinProducts] = useState(String(minVisitProducts));
  useEffect(() => setMinProducts(String(minVisitProducts)), [minVisitProducts]);
  const [product, setProduct] = useState<ProductDraft | null>(null);
  const [lineDraft, setLineDraft] = useState<{ id?: string; name: string; active: boolean } | null>(null);
  const [lineFilter, setLineFilter] = useState<string>("all");
  const lineName = (id?: string | null) => lines.find((l) => l.id === id)?.name || "";
  const shownProducts = products.filter((p) => lineFilter === "all" || (lineFilter === "none" ? !p.line_id : p.line_id === lineFilter));
  const [brick, setBrick] = useState<{ b: Brick; old?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [brickQ, setBrickQ] = useState("");

  const removeProduct = async (p: Product) => {
    if (!window.confirm(`Delete product "${p.name}"? This cannot be undone.`)) return;
    try {
      const res = await setupService.deleteProduct(p.id);
      if (res === "deleted") {
        toast.success("Product deleted");
        onChanged();
        return;
      }
      toast.error(`"${p.name}" is used in visits, samples or sales targets, so it can't be deleted.`, {
        duration: 10000,
        action: p.active
          ? { label: "Make inactive", onClick: () => void run(() => setupService.saveProduct({ ...p, active: false }), "Product made inactive") }
          : undefined,
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the product");
    }
  };
  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      onChanged();
      return true;
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const shownBricks = useMemo(() => {
    const q = brickQ.trim().toLowerCase();
    return bricks.filter((b) => !q || `${b.name} ${b.region} ${b.sector}`.toLowerCase().includes(q));
  }, [bricks, brickQ]);

  /** Excel / CSV with columns Brick, Region, Sector. */
  const importBricks = async (file: File) => {
    try {
      const XLSX = await loadXlsx();
      const wb = XLSX.read(await file.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]]);
      const pick = (r: Record<string, unknown>, ...keys: string[]) => {
        const k = Object.keys(r).find((x) => keys.includes(x.trim().toLowerCase()));
        return k ? String(r[k] ?? "").trim() : "";
      };
      const existing = new Set(bricks.map((b) => b.name.toLowerCase()));
      const toAdd = rows
        .map((r) => ({ name: pick(r, "brick", "name"), region: pick(r, "region"), sector: pick(r, "sector") }))
        .filter((b) => b.name && !existing.has(b.name.toLowerCase()));
      if (!toAdd.length) return toast.info("No new bricks found (columns: Brick, Region, Sector).");
      await run(async () => {
        for (const b of toAdd) await setupService.saveBrick(b);
      }, `${toAdd.length} bricks added`);
    } catch (e: any) {
      toast.error(e?.message || "Could not read the file");
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <Building2 className="size-4 text-brand" /> Company
        </div>
        <div className="flex max-w-md items-end gap-2">
          <div className="flex-1 space-y-1">
            <Label className="text-xs">Company name (shown in the header)</Label>
            <Input value={company} onChange={(e) => setCompany(e.target.value)} className="h-10 text-xs" />
          </div>
          <Button disabled={busy || !company.trim() || company === companyName} onClick={() => void run(() => setupService.saveCompanyName(company.trim()), "Saved")} className="h-10 font-bold">
            Save
          </Button>
        </div>
              <div className="space-y-1 pt-2">
          <Label className="text-xs">Company logo</Label>
          <LogoPicker value={companyLogo} disabled={busy} onChange={(l) => void run(() => setupService.saveLogo(companyId, l), l ? "Logo saved" : "Logo removed")} />
        </div>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <Briefcase className="size-4 text-brand" /> Admin does field work
        </div>
        <label className="flex max-w-2xl cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[#013571] cursor-pointer"
            checked={adminFieldWork}
            disabled={busy}
            onChange={(e) => void run(() => setupService.saveAdminFieldWork(e.target.checked), e.target.checked ? "Field work turned on for Admins" : "Field work turned off for Admins")}
          />
          <span className="text-xs text-muted-foreground">
            Turn this on when an Admin also visits customers, for example before the company has its own reps. Admins then get <b>My plan</b>, the{" "}
            <b>Start visit</b> button and samples in hand. When it is off, Admins only follow the team&apos;s plans, visits and field days.
          </span>
        </label>
      </section>

      <section className="space-y-2 rounded-xl border bg-card p-4">
        <div className="flex items-center gap-1.5 text-sm font-bold">
          <ClipboardCheck className="size-4 text-brand" /> Visit report
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label className="text-xs">Minimum products discussed per visit</Label>
            <Input type="number" min={0} max={10} value={minProducts} onChange={(e) => setMinProducts(e.target.value)} className="h-9 w-28 text-xs" />
          </div>
          <Button
            size="sm"
            className="h-9 text-xs font-bold"
            disabled={busy || minProducts === String(minVisitProducts) || !/^\d+$/.test(minProducts) || Number(minProducts) > 10}
            onClick={() => void run(() => setupService.saveMinVisitProducts(Number(minProducts)), "Visit report setting saved")}
          >
            Save
          </Button>
        </div>
        <p className="max-w-2xl text-xs text-muted-foreground">
          A rep can&apos;t submit a visit until this many of your products are selected under <b>Product Association</b>. Use 0 to make it optional.
          Products marked <b>Gift / giveaway</b> below are offered in the visit&apos;s Gift list instead.
        </p>
      </section>

      {supportLog.length > 0 && (
        <section className="space-y-2 rounded-xl border bg-card p-4">
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <LifeBuoy className="size-4 text-brand" /> Larenex support access
          </div>
          <p className="text-xs text-muted-foreground">Times the Larenex team opened your company to help you.</p>
          <ul className="divide-y text-xs">
            {supportLog.map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span className="font-semibold">{l.user_name || "Larenex support"}</span>
                <span className="text-muted-foreground">
                  {new Date(l.started_at).toLocaleString()} → {l.ended_at ? new Date(l.ended_at).toLocaleTimeString() : "open now"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <Layers className="size-4 text-brand" /> Lines
          </div>
          <Button size="sm" className="h-8 gap-1.5 text-xs font-bold" onClick={() => setLineDraft({ name: "", active: true })}>
            <Plus className="size-3.5" /> New line
          </Button>
        </div>
        <p className="max-w-2xl text-xs text-muted-foreground">
          Group your products into lines (e.g. Cardio line, Diabetes line). Give each rep a line in <b>Users &amp; Hierarchy</b>: the rep then reports visits and gets
          sales targets for that line&apos;s products.
        </p>
        {lines.length === 0 ? (
          <div className="rounded-xl border border-dashed bg-card p-5 text-center text-xs text-muted-foreground">No lines yet. Without lines every rep works on all your products.</div>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {lines.map((l) => {
              const prods = products.filter((p) => p.line_id === l.id && !p.is_competitor);
              return (
                <div key={l.id} className={`rounded-xl border bg-card p-3 ${l.active ? "" : "opacity-50"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <button type="button" className="text-left cursor-pointer" onClick={() => setLineFilter(l.id)}>
                      <div className="text-sm font-bold">{l.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {prods.length} product{prods.length === 1 ? "" : "s"}
                        {l.active ? "" : " · inactive"}
                      </div>
                    </button>
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setLineDraft({ id: l.id, name: l.name, active: l.active })}>
                      <Pencil className="size-3.5" />
                    </Button>
                  </div>
                  {prods.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {prods.map((p) => (
                        <span key={p.id} className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold">
                          {p.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <Pill className="size-4 text-brand" /> Products
          </div>
          <Button size="sm" className="h-8 gap-1.5 text-xs font-bold" onClick={() => setProduct({ name: "", company: "", is_competitor: false, is_gift: false, category: "", unit_price: null, active: true, code: "", line_id: lineFilter !== "all" && lineFilter !== "none" ? lineFilter : null })}>
            <Plus className="size-3.5" /> New product
          </Button>
        </div>
        {lines.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {[{ id: "all", name: "All" }, ...lines, { id: "none", name: "No line" }].map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLineFilter(l.id)}
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold cursor-pointer ${lineFilter === l.id ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
              >
                {l.name}
              </button>
            ))}
          </div>
        )}
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr className="text-left">
                <th className="p-2.5 font-semibold">Product</th>
                <th className="p-2.5 font-semibold">Code</th>
                <th className="p-2.5 font-semibold">Line</th>
                <th className="p-2.5 font-semibold">Company</th>
                <th className="p-2.5 font-semibold">Category</th>
                <th className="p-2.5 font-semibold">Price</th>
                <th className="p-2.5 font-semibold">Status</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shownProducts.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-muted-foreground">
                    Add your products, and the competitor products reps should report on.
                  </td>
                </tr>
              )}
              {shownProducts.map((p) => (
                <tr key={p.id} className={`border-t ${p.active ? "" : "opacity-50"}`}>
                  <td className="p-2.5 font-semibold">
                    {p.name}
                    {p.is_competitor && <span className="ml-1.5 rounded bg-accent px-1.5 py-0.5 text-[9px] font-bold text-accent-foreground">Competitor</span>}
                    {p.is_gift && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">Gift</span>}
                  </td>
                  <td className="p-2.5 font-mono text-[11px]">{p.code || "—"}</td>
                  <td className="p-2.5">{p.is_competitor ? "—" : lineName(p.line_id) || <span className="text-muted-foreground">No line</span>}</td>
                  <td className="p-2.5">{p.company}</td>
                  <td className="p-2.5">{p.category}</td>
                  <td className="p-2.5 font-mono">{p.unit_price ?? "—"}</td>
                  <td className="p-2.5">{p.active ? "Active" : "Inactive"}</td>
                  <td className="p-2.5 text-right">
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setProduct({ ...p })}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-destructive" title="Delete product" onClick={() => void removeProduct(p)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-bold">
            <MapPinned className="size-4 text-brand" /> Bricks (territories) · {bricks.length}
          </div>
          <div className="flex items-center gap-1.5">
            <Input value={brickQ} onChange={(e) => setBrickQ(e.target.value)} placeholder="Search…" className="h-8 w-44 text-xs" />
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold hover:bg-muted" title="Excel / CSV with columns Brick, Region, Sector">
              <Upload className="size-3.5" /> Import
              <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => e.target.files?.[0] && void importBricks(e.target.files[0])} />
            </label>
            <Button size="sm" className="h-8 gap-1.5 text-xs font-bold" onClick={() => setBrick({ b: { name: "", region: "", sector: "" } })}>
              <Plus className="size-3.5" /> New brick
            </Button>
          </div>
        </div>
        <div className="max-h-96 overflow-auto rounded-xl border bg-card">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-muted text-muted-foreground">
              <tr className="text-left">
                <th className="p-2.5 font-semibold">Brick</th>
                <th className="p-2.5 font-semibold">Region</th>
                <th className="p-2.5 font-semibold">Sector</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {shownBricks.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted-foreground">
                    No bricks yet. Add them one by one or import an Excel file.
                  </td>
                </tr>
              )}
              {shownBricks.map((b) => (
                <tr key={b.name} className="border-t">
                  <td className="p-2.5 font-semibold">{b.name}</td>
                  <td className="p-2.5">{b.region}</td>
                  <td className="p-2.5">{b.sector}</td>
                  <td className="p-2.5 text-right whitespace-nowrap">
                    <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setBrick({ b: { ...b }, old: b.name })}>
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-rose-600"
                      onClick={() => window.confirm(`Delete brick ${b.name}?`) && void run(() => setupService.deleteBrick(b.name), "Brick deleted")}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={!!product} onOpenChange={(o) => !o && setProduct(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>{product?.id ? "Edit product" : "New product"}</DialogTitle>
            <DialogDescription>Competitor products appear in visit reports so reps can log what doctors mention.</DialogDescription>
          </DialogHeader>
          {product && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Name *</Label>
                <Input value={product.name} onChange={(e) => setProduct({ ...product, name: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Product code (as in the sales report)</Label>
                <Input value={product.code || ""} onChange={(e) => setProduct({ ...product, code: e.target.value })} className="h-10 text-xs" placeholder="e.g. OFP-CD-0284" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Line</Label>
                <select
                  value={product.line_id || ""}
                  disabled={product.is_competitor}
                  onChange={(e) => setProduct({ ...product, line_id: e.target.value || null })}
                  className="h-10 w-full rounded-md border bg-background px-2 text-xs disabled:opacity-50"
                >
                  <option value="">No line</option>
                  {lines
                    .filter((l) => l.active || l.id === product.line_id)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Company</Label>
                <Input value={product.company} onChange={(e) => setProduct({ ...product, company: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Category</Label>
                <Input value={product.category} onChange={(e) => setProduct({ ...product, category: e.target.value })} className="h-10 text-xs" placeholder="e.g. Antibiotic" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Unit price (optional)</Label>
                <Input type="number" min={0} value={product.unit_price ?? ""} onChange={(e) => setProduct({ ...product, unit_price: e.target.value === "" ? null : Number(e.target.value) })} className="h-10 text-xs" />
              </div>
              <div className="flex flex-col justify-end gap-1.5 text-xs">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={product.is_competitor} onChange={(e) => setProduct({ ...product, is_competitor: e.target.checked })} /> Competitor product
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={!!product.is_gift} onChange={(e) => setProduct({ ...product, is_gift: e.target.checked })} /> Gift / giveaway
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={product.active} onChange={(e) => setProduct({ ...product, active: e.target.checked })} /> Active
                </label>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setProduct(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              disabled={busy || !product?.name.trim()}
              className="font-bold"
              onClick={async () => {
                if (product && (await run(() => setupService.saveProduct({ ...product, name: product.name.trim(), code: (product.code || "").trim(), line_id: product.is_competitor ? null : product.line_id || null }), "Product saved")))
                  setProduct(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!lineDraft} onOpenChange={(o) => !o && setLineDraft(null)}>
        <DialogContent className="max-w-sm" dir="ltr">
          <DialogHeader>
            <DialogTitle>{lineDraft?.id ? "Edit line" : "New line"}</DialogTitle>
            <DialogDescription>Renaming a line keeps its products and moves its reps with it.</DialogDescription>
          </DialogHeader>
          {lineDraft && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Line name *</Label>
                <Input value={lineDraft.name} onChange={(e) => setLineDraft({ ...lineDraft, name: e.target.value })} className="h-10 text-xs" placeholder="e.g. Cardio line" autoFocus />
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={lineDraft.active} onChange={(e) => setLineDraft({ ...lineDraft, active: e.target.checked })} /> Active
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setLineDraft(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              disabled={busy || !lineDraft?.name.trim()}
              className="font-bold"
              onClick={async () => {
                if (lineDraft && (await run(() => setupService.saveLine(lineDraft), "Line saved"))) setLineDraft(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!brick} onOpenChange={(o) => !o && setBrick(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>{brick?.old ? "Edit brick" : "New brick"}</DialogTitle>
            <DialogDescription>Renaming a brick moves its customers, users and plans with it.</DialogDescription>
          </DialogHeader>
          {brick && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Brick name *</Label>
                <Input value={brick.b.name} onChange={(e) => setBrick({ ...brick, b: { ...brick.b, name: e.target.value } })} className="h-10 text-xs" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Region</Label>
                  <Input value={brick.b.region} onChange={(e) => setBrick({ ...brick, b: { ...brick.b, region: e.target.value } })} className="h-10 text-xs" placeholder="e.g. Cairo" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Sector</Label>
                  <Input value={brick.b.sector} onChange={(e) => setBrick({ ...brick, b: { ...brick.b, sector: e.target.value } })} className="h-10 text-xs" />
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setBrick(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              disabled={busy || !brick?.b.name.trim()}
              className="font-bold"
              onClick={async () => {
                if (brick && (await run(() => setupService.saveBrick({ ...brick.b, name: brick.b.name.trim() }, brick.old), "Brick saved"))) setBrick(null);
              }}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
