import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Check, Megaphone, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NoBricksNotice } from "./NoBricksNotice";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { activityService } from "@/lib/crm.service";
import { ACTIVITY_TYPES, type Activity, type ActivityStatus, type ActivityType, type Customer, type Product } from "@/lib/crm.types";

interface Props {
  userId: string;
  userName: string;
  canRequest: boolean;
  canApprove: boolean;
  bricks: string[];
  customers: Customer[];
  products: Product[];
  isAdmin?: boolean;
  onGoSetup?: () => void;
}

const STATUS_STYLE: Record<ActivityStatus, string> = {
  pending: "bg-amber-100 text-amber-800 border-amber-200",
  approved: "bg-sky-100 text-sky-800 border-sky-200",
  rejected: "bg-rose-100 text-rose-800 border-rose-200",
  done: "bg-emerald-100 text-emerald-800 border-emerald-200",
  cancelled: "bg-slate-100 text-slate-600 border-slate-200",
};
const STATUS_LABEL: Record<ActivityStatus, string> = { pending: "Waiting for approval", approved: "Approved", rejected: "Rejected", done: "Done", cancelled: "Cancelled" };
const field = "w-full h-10 rounded-md border bg-background px-2 text-xs";
const MIN_DAYS_AHEAD = 3;

interface RequestForm {
  activity_type: ActivityType;
  title: string;
  brick: string;
  customer_id: string;
  planned_date: string;
  products: string[];
  expected_attendees: string;
  budget: string;
}

/** General field activities: round tables, medical days, pharmacy days, conferences, lectures. */
export function ActivitiesTab({ userId, userName, canRequest, canApprove, bricks, customers, products, isAdmin = false, onGoSetup }: Props) {
  const [list, setList] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | ActivityStatus>("all");
  const [form, setForm] = useState<RequestForm | null>(null);
  const [closing, setClosing] = useState<{ a: Activity; status: "done" | "cancelled"; attendees: string; note: string } | null>(null);
  const [deciding, setDeciding] = useState<{ a: Activity; decision: "approved" | "rejected"; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList(await activityService.list());
    } catch (e: any) {
      toast.error(e?.message || "Could not load activities");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const shown = list.filter((a) => filter === "all" || a.status === filter);
  const pending = list.filter((a) => a.status === "pending" && a.requested_by !== userId).length;
  const prodName = (id: string) => products.find((p) => p.id === id)?.name || "—";
  const custName = (id: string | null) => (id ? customers.find((c) => c.id === id)?.name : null);
  const minDate = new Date(Date.now() + MIN_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  const brickCustomers = useMemo(() => (form ? customers.filter((c) => c.active && c.brick === form.brick) : []), [customers, form]);

  const submit = async () => {
    if (!form) return;
    if (!form.title.trim()) return toast.error("Give the activity a title");
    if (!form.brick) return toast.error("Choose a brick");
    if (form.planned_date < minDate) return toast.error(`Request at least ${MIN_DAYS_AHEAD} days ahead`);
    setBusy(true);
    try {
      await activityService.request({
        requested_by_name: userName,
        activity_type: form.activity_type,
        title: form.title.trim(),
        brick: form.brick,
        customer_id: form.customer_id || null,
        planned_date: form.planned_date,
        products: form.products,
        expected_attendees: form.expected_attendees ? Number(form.expected_attendees) : null,
        budget: form.budget ? Number(form.budget) : null,
      });
      toast.success("Request sent to your manager");
      setForm(null);
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not send the request");
    } finally {
      setBusy(false);
    }
  };

  const decide = async () => {
    if (!deciding) return;
    setBusy(true);
    try {
      await activityService.decide(deciding.a.id, deciding.decision, deciding.note);
      toast.success(deciding.decision === "approved" ? "Approved" : "Rejected");
      setDeciding(null);
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (!closing) return;
    setBusy(true);
    try {
      await activityService.close(closing.a.id, closing.status, closing.attendees ? Number(closing.attendees) : null, closing.note);
      toast.success(closing.status === "done" ? "Outcome saved" : "Activity cancelled");
      setClosing(null);
      void load();
    } catch (e: any) {
      toast.error(e?.message || "Could not save");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(["all", "pending", "approved", "done", "rejected", "cancelled"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`rounded-full border px-3 py-1 text-xs font-bold cursor-pointer ${filter === f ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"}`}
            >
              {f === "all" ? "All" : STATUS_LABEL[f]}
              {f === "pending" && canApprove && pending > 0 ? ` (${pending})` : ""}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <Button variant="outline" size="sm" className="h-9" onClick={() => void load()}>
            <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {canRequest && (
            <Button
              size="sm"
              className="h-9 gap-1.5 text-xs font-bold"
              disabled={bricks.length === 0}
              onClick={() =>
                setForm({ activity_type: "Round table", title: "", brick: bricks[0] || "", customer_id: "", planned_date: minDate, products: [], expected_attendees: "", budget: "" })
              }
            >
              <Plus className="size-3.5" /> Request activity
            </Button>
          )}
        </div>
      </div>

      {canRequest && bricks.length === 0 && <NoBricksNotice isAdmin={isAdmin} onGoSetup={onGoSetup} />}

      {shown.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{loading ? "Loading…" : "No activities."}</div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {shown.map((a) => {
          const mine = a.requested_by === userId;
          return (
            <div key={a.id} className="space-y-2 rounded-xl border bg-card p-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-sm font-bold">
                    <Megaphone className="size-4 text-brand" /> {a.title}
                  </div>
                  <div className="text-muted-foreground">
                    {a.activity_type} · {new Date(`${a.planned_date}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" })} · {a.brick}
                  </div>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${STATUS_STYLE[a.status]}`}>{STATUS_LABEL[a.status]}</span>
              </div>
              <div className="text-muted-foreground">
                By {a.requested_by_name}
                {custName(a.customer_id) ? ` · with ${custName(a.customer_id)}` : ""}
                {a.expected_attendees ? ` · ${a.expected_attendees} expected` : ""}
                {a.budget ? ` · budget ${a.budget.toLocaleString("en-US")}` : ""}
              </div>
              {a.products.length > 0 && <div>Products: {a.products.map(prodName).join(", ")}</div>}
              {a.decided_by_name && (
                <div className="text-muted-foreground">
                  {a.status === "rejected" ? "Rejected" : "Approved"} by {a.decided_by_name}
                  {a.decision_note ? `: ${a.decision_note}` : ""}
                </div>
              )}
              {a.status === "done" && (
                <div className="rounded-lg bg-emerald-50 p-2 text-emerald-900">
                  {a.actual_attendees !== null ? `${a.actual_attendees} attended. ` : ""}
                  {a.outcome_note}
                </div>
              )}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {canApprove && !mine && a.status === "pending" && (
                  <>
                    <Button size="sm" className="h-8 gap-1 text-xs font-bold" onClick={() => setDeciding({ a, decision: "approved", note: "" })}>
                      <Check className="size-3.5" /> Approve
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setDeciding({ a, decision: "rejected", note: "" })}>
                      <X className="size-3.5" /> Reject
                    </Button>
                  </>
                )}
                {(mine || canApprove) && a.status === "approved" && (
                  <Button size="sm" variant="outline" className="h-8 text-xs font-bold" onClick={() => setClosing({ a, status: "done", attendees: "", note: "" })}>
                    Report outcome
                  </Button>
                )}
                {(mine || canApprove) && (a.status === "approved" || a.status === "pending") && (
                  <Button size="sm" variant="ghost" className="h-8 text-xs text-rose-600" onClick={() => setClosing({ a, status: "cancelled", attendees: "", note: "" })}>
                    Cancel
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* request */}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="ltr">
          <DialogHeader>
            <DialogTitle>Request an activity</DialogTitle>
            <DialogDescription>Your manager approves it. Request at least {MIN_DAYS_AHEAD} days ahead.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Type</Label>
                <select className={field} value={form.activity_type} onChange={(e) => setForm({ ...form, activity_type: e.target.value as ActivityType })}>
                  {ACTIVITY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Date</Label>
                <Input type="date" min={minDate} value={form.planned_date} onChange={(e) => setForm({ ...form, planned_date: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Title</Label>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={160} className="h-10 text-xs" placeholder="e.g. Cardiology round table, Nasr City" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Brick</Label>
                <select className={field} value={form.brick} onChange={(e) => setForm({ ...form, brick: e.target.value, customer_id: "" })}>
                  {bricks.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Host customer (optional)</Label>
                <select className={field} value={form.customer_id} onChange={(e) => setForm({ ...form, customer_id: e.target.value })}>
                  <option value="">—</option>
                  {brickCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Expected attendees</Label>
                <Input type="number" min={0} value={form.expected_attendees} onChange={(e) => setForm({ ...form, expected_attendees: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Budget (optional)</Label>
                <Input type="number" min={0} value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} className="h-10 text-xs" />
              </div>
              <div className="col-span-2 space-y-1">
                <Label className="text-xs">Products</Label>
                <div className="flex flex-wrap gap-1.5">
                  {products
                    .filter((p) => p.active && !p.is_competitor)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setForm({ ...form, products: form.products.includes(p.id) ? form.products.filter((x) => x !== p.id) : [...form.products, p.id] })}
                        className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${form.products.includes(p.id) ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"}`}
                      >
                        {p.name}
                      </button>
                    ))}
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void submit()} disabled={busy} className="font-bold">
              Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* approve / reject */}
      <Dialog open={!!deciding} onOpenChange={(o) => !o && setDeciding(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>{deciding?.decision === "approved" ? "Approve activity" : "Reject activity"}</DialogTitle>
            <DialogDescription>{deciding?.a.title}</DialogDescription>
          </DialogHeader>
          {deciding && (
            <Input value={deciding.note} onChange={(e) => setDeciding({ ...deciding, note: e.target.value })} placeholder="Note to the rep (optional)" className="h-10 text-xs" />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeciding(null)} disabled={busy}>
              Back
            </Button>
            <Button onClick={() => void decide()} disabled={busy} className="font-bold">
              {deciding?.decision === "approved" ? "Approve" : "Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* outcome / cancel */}
      <Dialog open={!!closing} onOpenChange={(o) => !o && setClosing(null)}>
        <DialogContent className="max-w-md" dir="ltr">
          <DialogHeader>
            <DialogTitle>{closing?.status === "done" ? "Report the outcome" : "Cancel activity"}</DialogTitle>
            <DialogDescription>{closing?.a.title}</DialogDescription>
          </DialogHeader>
          {closing && (
            <div className="space-y-3">
              {closing.status === "done" && (
                <div className="space-y-1">
                  <Label className="text-xs">Attendees</Label>
                  <Input type="number" min={0} value={closing.attendees} onChange={(e) => setClosing({ ...closing, attendees: e.target.value })} className="h-10 text-xs" />
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">{closing.status === "done" ? "How did it go?" : "Reason"}</Label>
                <textarea
                  rows={3}
                  value={closing.note}
                  onChange={(e) => setClosing({ ...closing, note: e.target.value })}
                  className="w-full rounded-md border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setClosing(null)} disabled={busy}>
              Back
            </Button>
            <Button onClick={() => void close()} disabled={busy} className="font-bold">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
