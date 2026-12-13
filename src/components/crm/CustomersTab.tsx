import React, { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { Download, MapPin, Pencil, Phone, Plus, RefreshCw, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NoBricksNotice } from "./NoBricksNotice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { customerService, mapsLink, visitService } from "@/lib/crm.service";
import {
  CLASS_TARGET,
  CUSTOMER_TYPE_LABEL,
  OUTCOME_LABEL,
  SPECIALTIES,
  type Customer,
  type CustomerClass,
  type CustomerType,
  type Product,
  type Visit,
} from "@/lib/crm.types";

interface Props {
  customers: Customer[];
  products: Product[];
  /** bricks the person may add customers to */
  bricks: string[];
  canEdit: boolean;
  /** Admin only: clear a saved GPS location so the next visit saves it again */
  canResetLocation?: boolean;
  /** Admin: open Setup (shown when there are no bricks yet) */
  onGoSetup?: () => void;
  /** called with the saved customer (new or updated) */
  onChanged: (saved: Customer) => void;
}

type Draft = Partial<Customer> & { customer_type: CustomerType; name: string; brick: string };

const field = "w-full h-10 rounded-md border bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/40";
/** The visit fields this screen reads (visits this month, last visit, the customer's last visits). */
const VISIT_COLUMNS = ["id", "customer_id", "check_in_at", "staff_name", "outcome", "products", "feedback", "next_step"] as const;
type VisitRow = Pick<Visit, (typeof VISIT_COLUMNS)[number]>;

const monthStart = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
};

const CLASS_STYLE: Record<CustomerClass, string> = {
  A: "bg-primary text-primary-foreground",
  B: "bg-sky-100 text-sky-800",
  C: "bg-slate-100 text-slate-700",
};

export function CustomersTab({ customers, products, bricks, canEdit, canResetLocation = false, onGoSetup, onChanged }: Props) {
  const [q, setQ] = useState("");
  const [type, setType] = useState<"" | CustomerType>("");
  const [cls, setCls] = useState<"" | CustomerClass>("");
  const [brick, setBrick] = useState("");
  const [coverage, setCoverage] = useState<"" | "missed" | "covered">("");
  const [showInactive, setShowInactive] = useState(false);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [loadingVisits, setLoadingVisits] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [detail, setDetail] = useState<Customer | null>(null);

  const loadVisits = async () => {
    setLoadingVisits(true);
    try {
      const from = new Date(Date.now() - 120 * 86_400_000);
      setVisits(await visitService.list(from, new Date(Date.now() + 86_400_000), { columns: VISIT_COLUMNS }));
    } catch (e: any) {
      toast.error(e?.message || "Could not load visits");
    } finally {
      setLoadingVisits(false);
    }
  };
  useEffect(() => {
    void loadVisits();
  }, []);

  const stats = useMemo(() => {
    const ms = monthStart().getTime();
    const m = new Map<string, { month: number; last: string | null }>();
    for (const v of visits) {
      if (!v.customer_id) continue;
      const s = m.get(v.customer_id) || { month: 0, last: null };
      if (Date.parse(v.check_in_at) >= ms) s.month += 1;
      if (!s.last || v.check_in_at > s.last) s.last = v.check_in_at;
      m.set(v.customer_id, s);
    }
    return m;
  }, [visits]);

  const brickOptions = useMemo(() => [...new Set([...bricks, ...customers.map((c) => c.brick)])].sort(), [bricks, customers]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return customers.filter((c) => {
      if (!showInactive && !c.active) return false;
      if (type && c.customer_type !== type) return false;
      if (cls && c.class !== cls) return false;
      if (brick && c.brick !== brick) return false;
      const done = stats.get(c.id)?.month || 0;
      if (coverage === "missed" && done >= c.monthly_target) return false;
      if (coverage === "covered" && done < c.monthly_target) return false;
      return !t || `${c.name} ${c.specialty} ${c.phone} ${c.address}`.toLowerCase().includes(t);
    });
  }, [customers, q, type, cls, brick, coverage, showInactive, stats]);

  // the cards follow the filters: counts are of the customers shown in the list
  const filtered = q.trim() !== "" || !!type || !!cls || !!brick || !!coverage || showInactive;
  const activeList = shown.filter((c) => c.active && c.monthly_target > 0);
  const coveredCount = activeList.filter((c) => (stats.get(c.id)?.month || 0) >= c.monthly_target).length;

  const openNew = () =>
    setDraft({ customer_type: "doctor", name: "", brick: bricks[0] || "", class: "B", specialty: "", monthly_target: CLASS_TARGET.B, address: "", phone: "", notes: "", active: true });

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return toast.error("Name is required");
    if (!draft.brick) return toast.error("Choose a brick");
    setSaving(true);
    try {
      const saved = await customerService.save({ ...draft, name: draft.name.trim() });
      toast.success(draft.id ? "Customer updated" : "Customer added");
      setDraft(null);
      onChanged(saved);
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
    } finally {
      setSaving(false);
    }
  };

  const exportXlsx = () => {
    const rows = shown.map((c) => ({
      Name: c.name,
      Type: CUSTOMER_TYPE_LABEL[c.customer_type],
      Specialty: c.specialty,
      Class: c.class,
      Brick: c.brick,
      Phone: c.phone,
      Address: c.address,
      "Visits this month": stats.get(c.id)?.month || 0,
      "Monthly target": c.monthly_target,
      "Last visit": stats.get(c.id)?.last ? new Date(stats.get(c.id)!.last!).toLocaleDateString("en-GB") : "",
      Active: c.active ? "Yes" : "No",
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Customers");
    XLSX.writeFile(wb, `larenex-customers-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const productName = (id: string) => products.find((p) => p.id === id)?.name || "—";
  const detailVisits = detail ? visits.filter((v) => v.customer_id === detail.id).slice(0, 15) : [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Customers" value={shown.length} hint={filtered ? `filtered · ${customers.filter((c) => c.active).length} in total` : undefined} />
        <Stat label="Class A" value={shown.filter((c) => c.class === "A").length} />
        <Stat label="Covered this month" value={`${coveredCount} / ${activeList.length}`} hint="visits ≥ monthly target" />
        <Stat label="Not visited this month" value={activeList.filter((c) => !stats.get(c.id)?.month).length} warn />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="absolute left-2 top-2.5 size-3.5 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, specialty, phone…" className="h-9 w-60 pl-7 text-xs" />
        </div>
        <select className={`${field} h-9 w-auto`} value={type} onChange={(e) => setType(e.target.value as any)}>
          <option value="">All types</option>
          {Object.entries(CUSTOMER_TYPE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select className={`${field} h-9 w-auto`} value={cls} onChange={(e) => setCls(e.target.value as any)}>
          <option value="">All classes</option>
          <option value="A">Class A</option>
          <option value="B">Class B</option>
          <option value="C">Class C</option>
        </select>
        <select className={`${field} h-9 w-auto`} value={brick} onChange={(e) => setBrick(e.target.value)}>
          <option value="">All bricks</option>
          {brickOptions.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <select className={`${field} h-9 w-auto`} value={coverage} onChange={(e) => setCoverage(e.target.value as any)}>
          <option value="">Any coverage</option>
          <option value="missed">Below target this month</option>
          <option value="covered">Target reached</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Inactive
        </label>
        <div className="ml-auto flex gap-1.5">
          <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={() => void loadVisits()}>
            <RefreshCw className={`size-3.5 ${loadingVisits ? "animate-spin" : ""}`} />
          </Button>
          <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs" onClick={exportXlsx}>
            <Download className="size-3.5" /> Excel
          </Button>
          {canEdit && (
            <Button size="sm" className="h-9 gap-1.5 text-xs font-bold" onClick={openNew} disabled={bricks.length === 0} title={bricks.length ? "" : "Add bricks first"}>
              <Plus className="size-3.5" /> New customer
            </Button>
          )}
        </div>
      </div>

      {canEdit && bricks.length === 0 && <NoBricksNotice isAdmin={canResetLocation} onGoSetup={onGoSetup} />}

      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-xs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr className="text-left">
              <th className="p-2.5 font-semibold">Customer</th>
              <th className="p-2.5 font-semibold">Class</th>
              <th className="p-2.5 font-semibold">Brick</th>
              <th className="p-2.5 font-semibold">This month</th>
              <th className="p-2.5 font-semibold">Last visit</th>
              <th className="p-2.5" />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-muted-foreground">
                  {customers.length === 0 ? "No customers yet." : "No customer matches the filters."}
                </td>
              </tr>
            )}
            {shown.slice(0, 500).map((c) => {
              const s = stats.get(c.id);
              const done = s?.month || 0;
              return (
                <tr key={c.id} className={`border-t hover:bg-muted/30 cursor-pointer ${c.active ? "" : "opacity-50"}`} onClick={() => setDetail(c)}>
                  <td className="p-2.5">
                    <div className="font-bold">{c.name}</div>
                    <div className="text-[10px] text-muted-foreground">
                      {CUSTOMER_TYPE_LABEL[c.customer_type]}
                      {c.specialty ? ` · ${c.specialty}` : ""}
                    </div>
                  </td>
                  <td className="p-2.5">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-black ${CLASS_STYLE[c.class]}`}>{c.class}</span>
                  </td>
                  <td className="p-2.5">{c.brick}</td>
                  <td className="p-2.5">
                    <span className={`font-mono font-bold ${done >= c.monthly_target ? "text-emerald-700" : done === 0 ? "text-rose-600" : "text-amber-700"}`}>
                      {done}/{c.monthly_target}
                    </span>
                  </td>
                  <td className="p-2.5 text-muted-foreground">{s?.last ? new Date(s.last).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—"}</td>
                  <td className="p-2.5 text-right">
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDraft({ ...c });
                        }}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length > 500 && <div className="border-t p-2 text-center text-[11px] text-muted-foreground">Showing 500 of {shown.length}. Narrow the filters or export to Excel.</div>}
      </div>

      {/* add / edit */}
      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="ltr">
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit customer" : "New customer"}</DialogTitle>
            <DialogDescription>Class sets how often the customer should be visited each month.</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Name *</Label>
                <Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-10 text-xs" placeholder="Dr. … / Pharmacy …" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Type</Label>
                <select className={field} value={draft.customer_type} onChange={(e) => setDraft({ ...draft, customer_type: e.target.value as CustomerType })}>
                  {Object.entries(CUSTOMER_TYPE_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Specialty</Label>
                <select className={field} value={draft.specialty || ""} onChange={(e) => setDraft({ ...draft, specialty: e.target.value })}>
                  <option value="">—</option>
                  {SPECIALTIES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Class</Label>
                <select
                  className={field}
                  value={draft.class}
                  onChange={(e) => {
                    const c = e.target.value as CustomerClass;
                    setDraft({ ...draft, class: c, monthly_target: CLASS_TARGET[c] });
                  }}
                >
                  <option value="A">A (key customer)</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Visits per month</Label>
                <Input type="number" min={0} max={31} value={draft.monthly_target ?? 0} onChange={(e) => setDraft({ ...draft, monthly_target: Math.max(0, Math.min(31, Number(e.target.value) || 0)) })} className="h-10 text-xs" />
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Brick *</Label>
                <select className={field} value={draft.brick} onChange={(e) => setDraft({ ...draft, brick: e.target.value })}>
                  <option value="">Choose…</option>
                  {[...new Set([...bricks, draft.brick].filter(Boolean))].sort().map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Phone</Label>
                <Input value={draft.phone || ""} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} className="h-10 text-xs" dir="ltr" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address</Label>
                <Input value={draft.address || ""} onChange={(e) => setDraft({ ...draft, address: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Notes</Label>
                <Input value={draft.notes || ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} className="h-10 text-xs" placeholder="Best visiting time, preferences…" />
              </div>
              {draft.id && (
                <label className="col-span-2 flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={draft.active !== false} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Active customer
                </label>
              )}
              {draft.id && (
                <div className="col-span-2 flex items-center justify-between gap-2 rounded-lg bg-muted/50 p-2 text-[11px]">
                  <span>
                    {draft.lat !== null && draft.lat !== undefined
                      ? `GPS location saved${draft.location_set_at ? ` on ${new Date(draft.location_set_at).toLocaleDateString("en-GB")}` : ""}. Every visit is measured against it.`
                      : "No GPS location yet: the first visit with good GPS saves it."}
                  </span>
                  {canResetLocation && draft.lat !== null && draft.lat !== undefined && (
                    <button type="button" className="shrink-0 font-bold text-rose-600 cursor-pointer" onClick={() => setDraft({ ...draft, lat: null, lng: null })}>
                      Clear (next visit saves it again)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={() => void save()} disabled={saving} className="font-bold">
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* customer card */}
      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="ltr">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Users className="size-4 text-brand" /> {detail.name}
                </DialogTitle>
                <DialogDescription>
                  {CUSTOMER_TYPE_LABEL[detail.customer_type]}
                  {detail.specialty ? ` · ${detail.specialty}` : ""} · Class {detail.class} · {detail.brick}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  {detail.phone && (
                    <a href={`tel:${detail.phone}`} className="flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold hover:bg-muted">
                      <Phone className="size-3" /> {detail.phone}
                    </a>
                  )}
                  {mapsLink(detail.lat, detail.lng) && (
                    <a href={mapsLink(detail.lat, detail.lng)!} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-full border px-2.5 py-1 font-semibold hover:bg-muted">
                      <MapPin className="size-3" /> Map
                    </a>
                  )}
                  <Badge variant="outline">
                    {stats.get(detail.id)?.month || 0}/{detail.monthly_target} visits this month
                  </Badge>
                </div>
                {detail.address && <div className="text-muted-foreground">{detail.address}</div>}
                {detail.notes && <div className="rounded-lg bg-muted/50 p-2">{detail.notes}</div>}
                <div>
                  <div className="mb-1.5 font-bold">Last visits</div>
                  {detailVisits.length === 0 && <div className="text-muted-foreground">No visits in the last 4 months.</div>}
                  <div className="space-y-1.5">
                    {detailVisits.map((v) => (
                      <div key={v.id} className="rounded-lg border p-2">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold">{v.staff_name}</span>
                          <span className="text-muted-foreground">{new Date(v.check_in_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>
                        </div>
                        {v.outcome && <div className="text-[11px]">{OUTCOME_LABEL[v.outcome]}</div>}
                        {v.products.length > 0 && <div className="text-[11px] text-muted-foreground">Products: {v.products.map(productName).join(", ")}</div>}
                        {v.feedback && <div className="mt-0.5">{v.feedback}</div>}
                        {v.next_step && <div className="mt-0.5 text-[11px] text-brand">Next: {v.next_step}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function Stat({ label, value, hint, warn }: { label: string; value: React.ReactNode; hint?: string; warn?: boolean }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={`mt-1 text-xl font-black tabular-nums ${warn ? "text-rose-600" : ""}`}>{value}</div>
      {hint && <div className="text-[10px] text-muted-foreground">{hint}</div>}
    </div>
  );
}
