import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Coaching, Customer, ExtraReason, Line, Product, StaffLite, Visit, VisitOutcome } from "@/lib/crm.types";
import { COACHING_LABEL, CUSTOMER_TYPE_LABEL, EXTRA_REASON_LABEL, OUTCOME_LABEL, VISIT_ACTIONS } from "@/lib/crm.types";
import {
  formatMinutes,
  getCurrentPosition,
  sampleBalances,
  sampleService,
  visitMinutes,
  visitService,
} from "@/lib/crm.service";
import { weeklyPlanService, currentWeekStart, todayCairo, type PlanEntry } from "@/lib/weekly-plan.service";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { toast } from "sonner";
import { MapPin, LogIn, LogOut, Loader2, Stethoscope, Save, Check, X, Info, Search } from "lucide-react";

interface VisitWidgetProps {
  userId: string;
  isRep: boolean;
  customers: Customer[];
  products: Product[];
  staff: StaffLite[];
  managerId?: string;
  /** called after a visit starts or ends (lists can refresh) */
  onChanged?: () => void;
  /** company minimum of products per visit report */
  minProducts?: number;
  /** company lines: a rep reports on the products of their own line */
  lines?: Line[];
}

const OTHER = "__other__";

/** window event: open the visit form for a customer, detail = { customerId, entry? } */
export const OPEN_VISIT_EVENT = "larenex:open-visit";
export function openVisitFor(customerId: string | null, entry?: PlanEntry) {
  window.dispatchEvent(new CustomEvent(OPEN_VISIT_EVENT, { detail: { customerId, entry } }));
}
/** A check-in further than this from the customer's saved location is flagged. */
export const FAR_FROM_CUSTOMER_M = 300;

const field = "w-full h-10 rounded-md border bg-background px-2 text-xs";

export function VisitWidget({ userId, isRep, customers, products, staff, managerId, onChanged, minProducts = 1, lines = [] }: VisitWidgetProps) {
  const [visit, setVisit] = useState<Visit | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  // start form
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [otherName, setOtherName] = useState("");
  const [planEntryId, setPlanEntryId] = useState<string | null>(null);
  const [jointWith, setJointWith] = useState("");
  const [todayPlan, setTodayPlan] = useState<PlanEntry[]>([]);

  // end form
  const [outcome, setOutcome] = useState<VisitOutcome>("positive");
  const [discussed, setDiscussed] = useState<string[]>([]);
  const [samples, setSamples] = useState<Record<string, number>>({});
  const [balance, setBalance] = useState<Map<string, number>>(new Map());
  const [feedback, setFeedback] = useState("");
  const [nextStep, setNextStep] = useState("");
  // interaction details (like the EVA interaction form)
  const [productQ, setProductQ] = useState("");
  const [extraYes, setExtraYes] = useState(false);
  const [extraProducts, setExtraProducts] = useState<string[]>([]);
  const [extraReason, setExtraReason] = useState<ExtraReason>("not_targeted_specialty");
  const [relatedHcps, setRelatedHcps] = useState<string[]>([]);
  const [hcpQ, setHcpQ] = useState("");
  const [coaching, setCoaching] = useState<Coaching>("none");
  const [giftId, setGiftId] = useState("");
  const [actions, setActions] = useState<string[]>([]);
  const [actionPick, setActionPick] = useState("");

  const active = useMemo(() => customers.filter((c) => c.active).sort((a, b) => a.name.localeCompare(b.name)), [customers]);
  // lower-case search text per customer, built once per customer list (not on every keystroke)
  const activeHay = useMemo(
    () => active.map((c) => ({ c, all: `${c.name} ${c.specialty} ${c.brick}`.toLowerCase(), doc: `${c.name} ${c.specialty}`.toLowerCase() })),
    [active]
  );
  // typing stays responsive; the filtered lists catch up in a background render
  const deferredSearch = useDeferredValue(search);
  const deferredHcpQ = useDeferredValue(hcpQ);
  const shown = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return (q ? activeHay.filter((h) => h.all.includes(q)).map((h) => h.c) : active).slice(0, 300);
  }, [active, activeHay, deferredSearch]);
  const managers = staff.filter((s) => s.active && s.user_id !== userId && ["District Manager", "Line Sales Manager", "Admin"].includes(s.role));
  const allOurs = products.filter((p) => p.active && !p.is_competitor && !p.is_gift);
  const myLine = lines.find((l) => l.name === staff.find((s) => s.user_id === userId)?.line);
  const lineOurs = myLine ? allOurs.filter((p) => p.line_id === myLine.id) : allOurs;
  // fall back to every product when the line holds fewer products than a visit needs
  const ours = lineOurs.length >= Math.max(1, minProducts) ? lineOurs : allOurs;
  const competitors = products.filter((p) => p.active && p.is_competitor && !p.is_gift);
  const gifts = products.filter((p) => p.active && p.is_gift);
  const visitCustomer = visit?.customer_id ? customers.find((c) => c.id === visit.customer_id) : undefined;
  // an HCO or pharmacy visit records the doctors met there (interaction coverage)
  const asksHcps = !!visitCustomer && visitCustomer.customer_type !== "doctor";
  const doctors = useMemo(() => {
    const q = deferredHcpQ.trim().toLowerCase();
    return activeHay
      .filter((h) => h.c.customer_type === "doctor" && (!q || h.doc.includes(q)))
      .map((h) => h.c)
      .sort((a, b) => Number(b.brick === visitCustomer?.brick) - Number(a.brick === visitCustomer?.brick) || a.name.localeCompare(b.name))
      .slice(0, 80);
  }, [activeHay, deferredHcpQ, visitCustomer?.brick]);
  const mainChosen = discussed.filter((id) => ours.some((p) => p.id === id));
  const draftKey = visit ? `larenex.visitDraft.${visit.id}` : "";

  const refresh = useCallback(async () => {
    try {
      setVisit(await visitService.open(userId));
    } catch (err: any) {
      console.warn("[Visit]", err?.message);
    } finally {
      setLoaded(true);
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!visit) return;
    const id = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [visit]);

  const openStart = async () => {
    setCustomerId(active.length ? "" : OTHER);
    setSearch("");
    setOtherName("");
    setPlanEntryId(null);
    setJointWith("");
    setOpen(true);
    if (isRep) {
      try {
        const plans = await weeklyPlanService.list(currentWeekStart());
        const today = todayCairo();
        setTodayPlan((plans.find((p) => p.rep_id === userId)?.entries || []).filter((e) => e.day === today && e.customer_id));
      } catch {
        setTodayPlan([]);
      }
    }
  };

  const openEnd = async () => {
    setOutcome("positive");
    setDiscussed([]);
    setSamples({});
    setFeedback("");
    setNextStep("");
    setProductQ("");
    setExtraYes(false);
    setExtraProducts([]);
    setExtraReason("not_targeted_specialty");
    setRelatedHcps([]);
    setHcpQ("");
    const jointRole = visit?.joint_with ? staff.find((s) => s.user_id === visit.joint_with)?.role : undefined;
    setCoaching(!visit?.joint_with ? "none" : jointRole === "District Manager" ? "DM" : jointRole === "Line Sales Manager" ? "LSM" : "others");
    setGiftId("");
    setActions([]);
    setActionPick("");
    // a saved draft of this visit's report comes back
    try {
      const d = draftKey ? JSON.parse(localStorage.getItem(draftKey) || "null") : null;
      if (d) {
        setOutcome(d.outcome ?? "positive");
        setDiscussed(d.discussed ?? []);
        setFeedback(d.feedback ?? "");
        setNextStep(d.nextStep ?? "");
        setExtraYes(!!d.extraYes);
        setExtraProducts(d.extraProducts ?? []);
        setExtraReason(d.extraReason ?? "not_targeted_specialty");
        setRelatedHcps(d.relatedHcps ?? []);
        if (d.coaching) setCoaching(d.coaching);
        setGiftId(d.giftId ?? "");
        setActions(d.actions ?? []);
      }
    } catch {
      /* ignore a broken draft */
    }
    setOpen(true);
    if (isRep) {
      try {
        const moves = await sampleService.moves();
        setBalance(sampleBalances(moves.filter((m) => m.rep_id === userId)).get(userId) || new Map());
      } catch {
        setBalance(new Map());
      }
    }
  };

  const pickFromPlan = (e: PlanEntry) => {
    setCustomerId(e.customer_id || "");
    setPlanEntryId(e.id || null);
  };

  // other screens (e.g. the Daily Report) open the visit of a planned customer
  const openFor = useRef<(d: { customerId: string | null; entry?: PlanEntry }) => void>(() => {});
  openFor.current = (d) => {
    if (visit) {
      if (d.customerId && visit.customer_id !== d.customerId) toast.info(`You are still in a visit at ${visit.place_name}. End it first.`);
      void openEnd();
      return;
    }
    void openStart().then(() => {
      if (d.entry) pickFromPlan(d.entry);
      else if (d.customerId) setCustomerId(d.customerId);
    });
  };
  useEffect(() => {
    const h = (ev: Event) => openFor.current((ev as CustomEvent).detail || {});
    window.addEventListener(OPEN_VISIT_EVENT, h);
    return () => window.removeEventListener(OPEN_VISIT_EVENT, h);
  }, []);

  const start = async () => {
    const cust = active.find((c) => c.id === customerId);
    const placeName = cust ? undefined : otherName.trim();
    if (!cust && !placeName) return toast.error("Choose a customer or type the place");
    setBusy(true);
    try {
      const fix = await getCurrentPosition();
      if (!fix) toast.warning("Location not available. The visit is saved without GPS and flagged for your manager.");
      // link to today's plan automatically when the customer is planned today
      const planned = planEntryId || todayPlan.find((e) => e.customer_id === cust?.id)?.id || null;
      const v = await visitService.start({ customerId: cust?.id, placeName, fix, planEntryId: planned, jointWith: jointWith || null });
      // the server saves the customer's location on the first good GPS visit and measures every later visit against it
      if (cust && fix) {
        if (v.set_location) {
          toast.info(`${cust.name}'s location is now saved from this visit. Next visits are measured against it.`);
        } else if (v.distance_m !== null && v.distance_m !== undefined) {
          if (v.distance_m > FAR_FROM_CUSTOMER_M) toast.warning(`You are ${v.distance_m} m from ${cust.name}'s saved location. The visit is flagged.`);
        } else if (cust.lat === null) {
          toast.warning(`GPS is too weak to save ${cust.name}'s location (±${Math.round(fix.accuracy ?? 0)} m). The next visit will try again.`);
        }
      }
      toast.success(`Visit started at ${v.place_name}`);
      setVisit(v);
      setOpen(false);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not start the visit");
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = () => {
    if (!draftKey) return;
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ outcome, discussed, feedback, nextStep, extraYes, extraProducts, extraReason, relatedHcps, coaching, giftId, actions }),
      );
      toast.success("Draft saved. You can finish the report before checking out.");
      setOpen(false);
    } catch {
      toast.error("Could not save the draft on this device");
    }
  };

  const end = async () => {
    if (!visit) return;
    const met = outcome !== "not_met";
    if (met && mainChosen.length < minProducts) return toast.error(`Choose at least ${minProducts} product${minProducts === 1 ? "" : "s"} in Product Association`);
    if (met && extraYes && extraProducts.length === 0) return toast.error("Choose the extra products, or answer No");
    setBusy(true);
    try {
      await visitService.details({
        products: met ? discussed : [],
        extraProducts: met && extraYes ? extraProducts : [],
        extraReason: met && !extraYes ? extraReason : null,
        relatedHcps: asksHcps ? relatedHcps : [],
        coaching,
        giftId: giftId || null,
        actions,
        met,
      });
      const fix = await getCurrentPosition();
      if (!fix) toast.warning("Location not available. The check-out is saved without GPS.");
      await visitService.end({
        fix,
        products: met ? discussed : [],
        feedback,
        nextStep,
        outcome,
        samples: Object.entries(samples).map(([product_id, qty]) => ({ product_id, qty })),
      });
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      toast.success(`Visit ended: ${formatMinutes(visitMinutes(visit))} at ${visit.place_name}`);
      setVisit(null);
      setOpen(false);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Could not end the visit");
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => setDiscussed((d) => (d.includes(id) ? d.filter((x) => x !== id) : [...d, id]));

  if (!loaded) return null;

  return (
    <>
      {visit ? (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void openEnd()}
          className="h-8 gap-1.5 text-xs font-bold bg-emerald-500/10 text-emerald-700 border-emerald-500/30 hover:bg-emerald-500/20"
          title={`In a visit at ${visit.place_name}`}
        >
          <MapPin className="size-3.5" />
          <span className="hidden sm:inline max-w-[120px] truncate">{visit.place_name}</span>
          <span className="font-mono">{formatMinutes(visitMinutes(visit))}</span>
          <LogOut className="size-3.5" />
        </Button>
      ) : (
        <Button size="sm" onClick={() => void openStart()} aria-label="Start visit" className="h-8 gap-1.5 text-xs font-bold bg-brand text-brand-foreground hover:bg-brand/90">
          <LogIn className="size-3.5" /> <span className="hidden sm:inline">Start visit</span>
        </Button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto" dir="ltr">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Stethoscope className="size-4 text-brand" /> {visit ? "End visit & report" : "Start a visit"}
            </DialogTitle>
            <DialogDescription>
              {visit
                ? `At ${visit.place_name} since ${new Date(visit.check_in_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} (${formatMinutes(visitMinutes(visit))}).`
                : "Your GPS location and the server time are recorded with the visit."}
            </DialogDescription>
          </DialogHeader>

          {!visit ? (
            <div className="space-y-3">
              {todayPlan.length > 0 && (
                <div className="space-y-1">
                  <Label className="text-xs">From today's plan</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {todayPlan.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => pickFromPlan(e)}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                          planEntryId === e.id ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"
                        }`}
                      >
                        {e.place_name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-xs">Customer</Label>
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, specialty, brick…" className="h-9 text-xs" />
                <select
                  value={customerId}
                  onChange={(e) => {
                    setCustomerId(e.target.value);
                    setPlanEntryId(null);
                  }}
                  className={field}
                >
                  {active.length > 0 && <option value="">Select customer…</option>}
                  {shown.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} — {c.specialty || c.customer_type} ({c.class}) · {c.brick}
                    </option>
                  ))}
                  <option value={OTHER}>Other place (event, office…)</option>
                </select>
                {customerId === OTHER && (
                  <Input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="Place name" className="h-10 text-xs mt-2" />
                )}
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Double visit with (optional)</Label>
                <select value={jointWith} onChange={(e) => setJointWith(e.target.value)} className={field}>
                  <option value="">Alone</option>
                  {managers
                    .sort((a, b) => (a.user_id === managerId ? -1 : b.user_id === managerId ? 1 : a.display_name.localeCompare(b.display_name)))
                    .map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Stethoscope className="size-5" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{visit.place_name}</div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {visitCustomer ? `${visitCustomer.specialty || CUSTOMER_TYPE_LABEL[visitCustomer.customer_type]} · Class ${visitCustomer.class} · ${visitCustomer.brick}` : "Other place"}
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">Outcome</Label>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.keys(OUTCOME_LABEL) as VisitOutcome[]).map((o) => (
                    <button
                      key={o}
                      type="button"
                      onClick={() => setOutcome(o)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                        outcome === o ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"
                      }`}
                    >
                      {OUTCOME_LABEL[o]}
                    </button>
                  ))}
                </div>
              </div>

              {outcome !== "not_met" && (
                <Section title="Product Association" required>
                  <div className="relative">
                    <Search className="absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input value={productQ} onChange={(e) => setProductQ(e.target.value)} placeholder="Search by name" className="h-9 pl-7 text-xs" />
                  </div>
                  <div className="grid max-h-44 grid-cols-2 gap-1.5 overflow-y-auto">
                    {ours
                      .filter((p) => !productQ.trim() || p.name.toLowerCase().includes(productQ.trim().toLowerCase()))
                      .map((p) => (
                        <label key={p.id} className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 text-[11px] ${discussed.includes(p.id) ? "border-primary bg-primary/5" : "bg-card"}`}>
                          <input type="checkbox" className="mt-0.5" checked={discussed.includes(p.id)} onChange={() => toggle(p.id)} />
                          <span className="font-semibold leading-snug">{p.name}</span>
                        </label>
                      ))}
                    {ours.length === 0 && <p className="col-span-2 text-[11px] text-muted-foreground">No products yet. The Admin adds them in Setup.</p>}
                  </div>
                  <div className="rounded-md border border-dashed bg-muted/30 p-2">
                    <div className="mb-1 text-[11px] font-bold">Selected Products</div>
                    {mainChosen.length ? (
                      <div className="flex flex-wrap gap-1">
                        {mainChosen.map((id) => (
                          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground">
                            {products.find((p) => p.id === id)?.name}
                            <button type="button" onClick={() => toggle(id)} className="cursor-pointer" aria-label="Remove">
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {mainChosen.length < minProducts && (
                      <div className="py-1 text-center text-[11px] text-muted-foreground">
                        Choose {minProducts - mainChosen.length} more product{minProducts - mainChosen.length === 1 ? "" : "s"}
                      </div>
                    )}
                  </div>
                  {competitors.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-muted-foreground">Competitor products the customer mentioned</div>
                      <div className="flex flex-wrap gap-1.5">
                        {competitors.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => toggle(p.id)}
                            className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${discussed.includes(p.id) ? "bg-brand text-brand-foreground border-brand" : "bg-card hover:bg-muted"}`}
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </Section>
              )}

              {outcome !== "not_met" && (
                <Section title="Extra-Product Association" required>
                  <div className="text-xs">Were there extra products communicated?</div>
                  <div className="flex gap-4 text-xs">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="radio" checked={extraYes} onChange={() => setExtraYes(true)} /> Yes
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="radio" checked={!extraYes} onChange={() => setExtraYes(false)} /> No
                    </label>
                  </div>
                  {extraYes ? (
                    <div className="flex flex-wrap gap-1.5">
                      {ours
                        .filter((p) => !discussed.includes(p.id))
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => setExtraProducts((x) => (x.includes(p.id) ? x.filter((y) => y !== p.id) : [...x, p.id]))}
                            className={`rounded border px-2 py-1 text-[11px] cursor-pointer ${extraProducts.includes(p.id) ? "bg-primary text-primary-foreground border-primary" : "bg-card hover:bg-muted"}`}
                          >
                            {p.name}
                          </button>
                        ))}
                    </div>
                  ) : (
                    <div className="space-y-1 text-xs">
                      <div className="text-muted-foreground">Reason behind this action:</div>
                      {(Object.keys(EXTRA_REASON_LABEL) as ExtraReason[]).map((r) => (
                        <label key={r} className="flex cursor-pointer items-center gap-1.5">
                          <input type="radio" checked={extraReason === r} onChange={() => setExtraReason(r)} /> {EXTRA_REASON_LABEL[r]}
                        </label>
                      ))}
                    </div>
                  )}
                </Section>
              )}

              <Section title="Interaction Coverage" required>
                {asksHcps && (
                  <div className="space-y-1">
                    <div className="text-xs">Choose related HCPs:</div>
                    <Input value={hcpQ} onChange={(e) => setHcpQ(e.target.value)} placeholder="Search doctors" className="h-8 text-xs" />
                    {relatedHcps.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {relatedHcps.map((id) => (
                          <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                            {customers.find((c) => c.id === id)?.name}
                            <button type="button" onClick={() => setRelatedHcps((x) => x.filter((y) => y !== id))} className="cursor-pointer" aria-label="Remove">
                              <X className="size-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="max-h-32 overflow-y-auto rounded-md border">
                      {doctors.map((c) => (
                        <label key={c.id} className="flex cursor-pointer items-center gap-2 border-b px-2 py-1 text-[11px] last:border-0 hover:bg-muted/40">
                          <input
                            type="checkbox"
                            checked={relatedHcps.includes(c.id)}
                            onChange={() => setRelatedHcps((x) => (x.includes(c.id) ? x.filter((y) => y !== c.id) : [...x, c.id]))}
                          />
                          <span className="flex-1 truncate">{c.name}</span>
                          <span className="text-muted-foreground">{c.specialty}</span>
                        </label>
                      ))}
                      {doctors.length === 0 && <div className="p-2 text-[11px] text-muted-foreground">No doctors found.</div>}
                    </div>
                  </div>
                )}
                <div className="text-xs">Coaching:</div>
                <div className="grid grid-cols-2 gap-1 text-xs sm:grid-cols-4">
                  {(Object.keys(COACHING_LABEL) as Coaching[]).map((c) => (
                    <label key={c} className="flex cursor-pointer items-center gap-1.5">
                      <input type="radio" checked={coaching === c} onChange={() => setCoaching(c)} /> {COACHING_LABEL[c]}
                    </label>
                  ))}
                </div>
              </Section>

              {gifts.length > 0 && (
                <Section title="Gift">
                  <select value={giftId} onChange={(e) => setGiftId(e.target.value)} className={field}>
                    <option value="">Select Gift</option>
                    {gifts.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </Section>
              )}

              {isRep && outcome !== "not_met" && [...balance.entries()].some(([, q]) => q > 0) && (
                <Section title="Samples given">
                  <div className="space-y-1.5">
                    {ours
                      .filter((p) => (balance.get(p.id) || 0) > 0)
                      .map((p) => (
                        <div key={p.id} className="flex items-center gap-2 text-xs">
                          <span className="flex-1 truncate">{p.name}</span>
                          <span className="text-[10px] text-muted-foreground">in hand {balance.get(p.id)}</span>
                          <Input
                            type="number"
                            min={0}
                            max={balance.get(p.id)}
                            value={samples[p.id] || ""}
                            onChange={(e) => setSamples((s) => ({ ...s, [p.id]: Math.max(0, Math.min(balance.get(p.id) || 0, Number(e.target.value) || 0)) }))}
                            className="h-8 w-20 text-xs"
                          />
                        </div>
                      ))}
                  </div>
                </Section>
              )}

              <Section title="Actions">
                <div className="flex gap-2">
                  <select value={actionPick} onChange={(e) => setActionPick(e.target.value)} className={field}>
                    <option value="">Select Action</option>
                    {VISIT_ACTIONS.filter((a) => !actions.includes(a)).map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-10 text-xs font-bold"
                    disabled={!actionPick}
                    onClick={() => {
                      setActions((x) => [...x, actionPick]);
                      setActionPick("");
                    }}
                  >
                    Add
                  </Button>
                </div>
                <div className="text-[11px] font-bold">Submitted Actions</div>
                {actions.length ? (
                  <div className="flex flex-wrap gap-1">
                    {actions.map((a) => (
                      <span key={a} className="inline-flex items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-[11px]">
                        {a}
                        <button type="button" onClick={() => setActions((x) => x.filter((y) => y !== a))} className="cursor-pointer" aria-label="Remove">
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2 rounded-md border bg-muted/30 px-2 py-2 text-[11px] text-muted-foreground">
                    <Info className="size-3.5 text-primary" /> No submitted actions yet.
                  </div>
                )}
              </Section>

              <Section title="Comments">
                <textarea
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  rows={3}
                  maxLength={1000}
                  className="w-full rounded-md border bg-background p-2 text-xs outline-none focus:ring-2 focus:ring-primary/30"
                  placeholder="Enter your comments here..."
                />
                <Input value={nextStep} onChange={(e) => setNextStep(e.target.value)} maxLength={300} className="h-9 text-xs" placeholder="Next step (optional), e.g. bring study reprint" />
              </Section>
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            {visit ? (
              <>
                <Button onClick={saveDraft} disabled={busy} className="gap-1.5 bg-blue-600 font-bold text-white hover:bg-blue-700">
                  <Save className="size-3.5" /> Save Draft
                </Button>
                <Button onClick={() => void end()} disabled={busy} className="gap-1.5 bg-emerald-600 font-bold text-white hover:bg-emerald-700">
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Submit
                </Button>
              </>
            ) : (
              <Button onClick={() => void start()} disabled={busy} className="gap-1.5 font-bold">
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />} Check in
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Section({ title, required, children }: { title: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="text-sm font-bold">{title}</div>
        <span className={`text-[11px] ${required ? "text-red-600" : "text-muted-foreground"}`}>{required ? "(required)" : "(optional)"}</span>
      </div>
      {children}
    </div>
  );
}
