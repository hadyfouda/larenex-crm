import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Package, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { sampleBalances, sampleService } from "@/lib/crm.service";
import { can, type StaffRole } from "@/lib/permissions";
import type { Customer, Product, SampleMove, StaffLite } from "@/lib/crm.types";

interface Props {
  userId: string;
  canManage: boolean;
  products: Product[];
  staff: StaffLite[];
  customers: Customer[];
  /** Admins hold samples only when the company lets them do field work */
  adminFieldWork?: boolean;
}

const REASON_LABEL: Record<SampleMove["reason"], string> = { issued: "Issued", given: "Given to customer", returned: "Returned", correction: "Correction" };
const field = "w-full h-10 rounded-md border bg-background px-2 text-xs";

export function SamplesTab({ userId, canManage, products, staff, customers, adminFieldWork = true }: Props) {
  const [moves, setMoves] = useState<SampleMove[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<{ repId: string; productId: string; qty: number; reason: "issued" | "returned" | "correction"; note: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMoves(await sampleService.moves());
    } catch (e: any) {
      toast.error(e?.message || "Could not load samples");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // everyone who carries samples (reps, and the Admin when they do field work)
  const reps = staff.filter((s) => s.active !== false && can(s.role as StaffRole, "hold_samples") && (adminFieldWork || s.role !== "Admin"));
  const ours = products.filter((p) => !p.is_competitor);
  const balances = useMemo(() => sampleBalances(moves), [moves]);
  const repIds = [...new Set([...reps.map((r) => r.user_id), ...balances.keys()])];
  const name = (id: string) => staff.find((s) => s.user_id === id)?.display_name || "—";
  const prod = (id: string) => products.find((p) => p.id === id)?.name || "—";
  const cust = (id: string | null) => (id ? customers.find((c) => c.id === id)?.name || "" : "");
  const shownProducts = ours.filter((p) => p.active || [...balances.values()].some((m) => (m.get(p.id) || 0) !== 0));

  const save = async () => {
    if (!form) return;
    if (!form.repId || !form.productId) return toast.error("Choose the rep and the product");
    if (!form.qty) return toast.error("Enter a quantity");
    const qty = form.reason === "returned" ? -Math.abs(form.qty) : form.reason === "issued" ? Math.abs(form.qty) : form.qty;
    setSaving(true);
    try {
      await sampleService.adminMove({ repId: form.repId, productId: form.productId, qty, reason: form.reason, note: form.note, byUserId: userId });
      toast.success("Saved");
      setForm(null);
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          Samples in each rep's hand. Reps give samples at the end of a visit; an Admin issues and corrects stock.
        </p>
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" className="h-9" onClick={() => void load()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {canManage && (
            <Button size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={() => setForm({ repId: "", productId: "", qty: 0, reason: "issued", note: "" })}>
              <Plus className="size-3.5" /> Issue / correct
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="p-2.5 font-semibold">Rep</th>
              {shownProducts.map((p) => (
                <th key={p.id} className="p-2.5 font-semibold">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {repIds.length === 0 && (
              <tr>
                <td colSpan={shownProducts.length + 1} className="p-8 text-center text-muted-foreground">
                  {loading ? "Loading…" : "No samples yet."}
                </td>
              </tr>
            )}
            {repIds.map((id) => (
              <tr key={id} className="border-t">
                <td className="p-2.5 font-semibold">{name(id)}</td>
                {shownProducts.map((p) => {
                  const q = balances.get(id)?.get(p.id) || 0;
                  return (
                    <td key={p.id} className={`p-2.5 font-mono ${q === 0 ? "text-muted-foreground" : q < 5 ? "text-amber-700 font-bold" : "font-bold"}`}>
                      {q}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div>
        <div className="mb-2 flex items-center gap-1.5 text-sm font-bold">
          <Package className="size-4 text-brand" /> Latest movements
        </div>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-xs">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr className="text-left">
                <th className="p-2.5 font-semibold">Date</th>
                <th className="p-2.5 font-semibold">Rep</th>
                <th className="p-2.5 font-semibold">Product</th>
                <th className="p-2.5 font-semibold">Qty</th>
                <th className="p-2.5 font-semibold">Type</th>
                <th className="p-2.5 font-semibold">Customer / note</th>
              </tr>
            </thead>
            <tbody>
              {moves.slice(0, 100).map((m) => (
                <tr key={m.id} className="border-t">
                  <td className="p-2.5 whitespace-nowrap">{new Date(m.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</td>
                  <td className="p-2.5">{name(m.rep_id)}</td>
                  <td className="p-2.5">{prod(m.product_id)}</td>
                  <td className={`p-2.5 font-mono font-bold ${m.qty < 0 ? "text-rose-600" : "text-emerald-700"}`}>{m.qty > 0 ? `+${m.qty}` : m.qty}</td>
                  <td className="p-2.5">{REASON_LABEL[m.reason]}</td>
                  <td className="p-2.5 text-muted-foreground">{cust(m.customer_id) || m.note || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>Samples: issue or correct</DialogTitle>
            <DialogDescription>Issued adds to the rep's hand, returned takes back, a correction can be + or −.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-xs">Rep</Label>
                <select className={field} value={form.repId} onChange={(e) => setForm({ ...form, repId: e.target.value })}>
                  <option value="">Choose…</option>
                  {reps
                    .filter((r) => r.active)
                    .map((r) => (
                      <option key={r.user_id} value={r.user_id}>
                        {r.display_name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Product</Label>
                <select className={field} value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
                  <option value="">Choose…</option>
                  {ours
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Type</Label>
                  <select className={field} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value as any })}>
                    <option value="issued">Issued</option>
                    <option value="returned">Returned</option>
                    <option value="correction">Correction (+/−)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Quantity</Label>
                  <Input type="number" value={form.qty || ""} onChange={(e) => setForm({ ...form, qty: Math.trunc(Number(e.target.value) || 0) })} className="h-10 text-xs" />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Note</Label>
                <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className="h-10 text-xs" />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving} className="font-bold">
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
