// Larenex: rep targets (quotas) and monthly KPIs.
import { need } from "./supabase";
import type { Customer, StaffLite, Visit } from "./crm.types";
import type { WeeklyPlan } from "./weekly-plan.service";
import { visitFlags } from "@/components/crm/VisitsTab";
import { cairoDay } from "./dates";

export { cairoDay };

export type TargetField =
  | "min_doctors"
  | "min_hco"
  | "min_pharmacies"
  | "hcp_calls_per_day"
  | "hco_calls_per_day"
  | "pharmacy_calls_per_day"
  | "coverage_pct"
  | "frequency_pct"
  | "class_a_pct"
  | "field_days"
  | "plan_pct"
  | "max_gps_flag_pct";

export type Targets = Partial<Record<TargetField, number | null>>;

export interface TargetRow extends Targets {
  id: string;
  rep_id: string | null;
  updated_by_name: string | null;
  updated_at: string;
}

export interface KpiReview {
  id: string;
  rep_id: string;
  month: string;
  score: number | null;
  kpis: Record<string, unknown>;
  comment: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string;
}

export type KpiKey =
  | "hcpCount"
  | "hcoCount"
  | "pharmacyCount"
  | "hcpCalls"
  | "hcoCalls"
  | "pharmacyCalls"
  | "coverage"
  | "frequency"
  | "classA"
  | "fieldDays"
  | "plan"
  | "gps";

export interface KpiDef {
  key: KpiKey;
  label: string;
  short: string;
  target: TargetField;
  unit: "" | "%";
  decimals: number;
  /** "max": lower is better (the target is a ceiling) */
  kind: "min" | "max";
  hint: string;
  placeholder: number;
}

export const KPI_DEFS: KpiDef[] = [
  { key: "hcpCount", label: "HCP in list", short: "HCP", target: "min_doctors", unit: "", decimals: 0, kind: "min", hint: "Active doctors in the rep's bricks", placeholder: 110 },
  { key: "hcoCount", label: "HCO in list", short: "HCO", target: "min_hco", unit: "", decimals: 0, kind: "min", hint: "Active hospitals, clinics and medical centers in the rep's bricks", placeholder: 18 },
  { key: "pharmacyCount", label: "Pharmacies in list", short: "Pharm.", target: "min_pharmacies", unit: "", decimals: 0, kind: "min", hint: "Active pharmacies in the rep's bricks", placeholder: 58 },
  { key: "hcpCalls", label: "HCP calls / day", short: "HCP/day", target: "hcp_calls_per_day", unit: "", decimals: 1, kind: "min", hint: "Doctor visits per day with doctor visits", placeholder: 8 },
  { key: "hcoCalls", label: "HCO calls / day", short: "HCO/day", target: "hco_calls_per_day", unit: "", decimals: 1, kind: "min", hint: "Hospital / clinic visits per day with HCO visits", placeholder: 2 },
  { key: "pharmacyCalls", label: "Pharmacy calls / day", short: "Pharm./day", target: "pharmacy_calls_per_day", unit: "", decimals: 1, kind: "min", hint: "Pharmacy visits per day with pharmacy visits", placeholder: 8 },
  { key: "coverage", label: "Customer coverage", short: "Coverage", target: "coverage_pct", unit: "%", decimals: 0, kind: "min", hint: "List customers visited at least once this month", placeholder: 90 },
  { key: "frequency", label: "Frequency", short: "Frequency", target: "frequency_pct", unit: "%", decimals: 0, kind: "min", hint: "Customers that got all the visits of their monthly target", placeholder: 90 },
  { key: "classA", label: "Class A at target", short: "Class A", target: "class_a_pct", unit: "%", decimals: 0, kind: "min", hint: "Class A customers that got all their monthly visits", placeholder: 100 },
  { key: "fieldDays", label: "Working days", short: "Work days", target: "field_days", unit: "", decimals: 0, kind: "min", hint: "Days with at least one visit (target = requested working days)", placeholder: 20 },
  { key: "plan", label: "Reported vs planned", short: "Plan", target: "plan_pct", unit: "%", decimals: 0, kind: "min", hint: "Planned customer visits that were made", placeholder: 85 },
  { key: "gps", label: "GPS flags", short: "GPS", target: "max_gps_flag_pct", unit: "%", decimals: 0, kind: "max", hint: "Visits with a GPS problem (no GPS, far from the customer, too short…). Lower is better", placeholder: 5 },
];

export type Segment = "hcp" | "hco" | "pharmacy";
export const SEGMENT_LABEL: Record<Segment, string> = { hcp: "HCP", hco: "HCO", pharmacy: "Pharmacy" };

export function segmentOf(type: string): Segment | null {
  if (type === "doctor") return "hcp";
  if (type === "pharmacy" || type === "distributor") return "pharmacy";
  if (type === "hospital" || type === "clinic" || type === "medical_center") return "hco";
  return null;
}

export interface SegmentStats {
  count: number;
  workingDays: number;
  /** visits */
  reported: number;
  /** visits required by the monthly targets */
  requested: number;
  /** planned visits this month */
  planned: number;
  covered: number;
  perDay: number;
  coverage: number;
  coveragePlan: number;
}

export interface RepKpis {
  values: Record<KpiKey, number>;
  seg: Record<Segment, SegmentStats>;
  detail: {
    listSize: number;
    visits: number;
    covered: number;
    requested: number;
    targeted: number;
    atTarget: number;
    reported: number;
    classA: number;
    classAReached: number;
    planned: number;
    planDone: number;
    flagged: number;
    doubleVisits: number;
    coachingDays: number;
    grades: Record<"A" | "B" | "C", number>;
  };
}

/** Company default merged with the rep's own targets (a rep value overrides, field by field). */
export function effectiveTargets(repId: string, rows: TargetRow[]): Targets {
  const def = rows.find((r) => !r.rep_id) || {};
  const own = rows.find((r) => r.rep_id === repId) || {};
  const out: Targets = {};
  for (const d of KPI_DEFS) {
    const v = (own as Targets)[d.target] ?? (def as Targets)[d.target] ?? null;
    out[d.target] = v === null || v === undefined ? null : Number(v);
  }
  return out;
}

/** Customers by id and visits by rep, built once and shared by every computeRepKpis call. */
export interface KpiIndex {
  customersById: Map<string, Customer>;
  visitsByUser: Map<string, Visit[]>;
}

export function buildKpiIndex(customers: Customer[], visits: Visit[]): KpiIndex {
  const visitsByUser = new Map<string, Visit[]>();
  for (const v of visits) {
    const a = visitsByUser.get(v.user_id);
    if (a) a.push(v);
    else visitsByUser.set(v.user_id, [v]);
  }
  return { customersById: new Map(customers.map((c) => [c.id, c])), visitsByUser };
}

export function computeRepKpis(args: {
  repId: string;
  bricks: string[];
  customers: Customer[];
  visits: Visit[];
  plans: WeeklyPlan[];
  monthStart: string; // YYYY-MM-01
  monthEnd: string; // last day of the month
  today: string;
  /** from buildKpiIndex(customers, visits): pass it when computing many reps */
  index?: KpiIndex;
}): RepKpis {
  const { repId, customers, monthStart, monthEnd, today } = args;
  const bricks = new Set(args.bricks);
  const byId = args.index ? args.index.customersById : new Map(customers.map((c) => [c.id, c]));
  const list = customers.filter((c) => c.active && bricks.has(c.brick));
  const rv = args.index ? args.index.visitsByUser.get(repId) || [] : args.visits.filter((v) => v.user_id === repId);
  const pct = (a: number, b: number) => (b ? (a / b) * 100 : 0);

  const blank = (): SegmentStats => ({ count: 0, workingDays: 0, reported: 0, requested: 0, planned: 0, covered: 0, perDay: 0, coverage: 0, coveragePlan: 0 });
  const seg: Record<Segment, SegmentStats> = { hcp: blank(), hco: blank(), pharmacy: blank() };
  const segDays: Record<Segment, Set<string>> = { hcp: new Set(), hco: new Set(), pharmacy: new Set() };
  for (const c of list) {
    const s = segmentOf(c.customer_type);
    if (!s) continue;
    seg[s].count += 1;
    seg[s].requested += c.monthly_target > 0 ? c.monthly_target : 0;
  }

  const days = new Set<string>();
  const coachDays = new Set<string>();
  const per = new Map<string, number>();
  const byKey = new Set<string>();
  let flagged = 0;
  for (const v of rv) {
    const day = cairoDay(v.check_in_at);
    days.add(day);
    if (v.customer_id) byKey.add(`${v.customer_id}|${day}`);
    if (v.joint_with) coachDays.add(day);
    const c = v.customer_id ? byId.get(v.customer_id) : undefined;
    if (v.customer_id) per.set(v.customer_id, (per.get(v.customer_id) || 0) + 1);
    const s = c ? segmentOf(c.customer_type) : null;
    if (s) {
      seg[s].reported += 1;
      segDays[s].add(day);
    }
    if (visitFlags(v, c).length) flagged += 1;
  }
  for (const c of list) {
    const s = segmentOf(c.customer_type);
    if (s && (per.get(c.id) || 0) > 0) seg[s].covered += 1;
  }

  // plan vs actual: the rep's planned customer visits in this month up to today
  const lastDay = today < monthEnd ? today : monthEnd;
  const byEntry = new Set(rv.map((v) => v.plan_entry_id).filter(Boolean) as string[]);
  let planned = 0;
  let planDone = 0;
  for (const p of args.plans) {
    if (p.rep_id !== repId) continue;
    for (const e of p.entries) {
      if (!e.customer_id || e.day < monthStart || e.day > monthEnd) continue;
      const c = byId.get(e.customer_id);
      const s = c ? segmentOf(c.customer_type) : null;
      if (s) seg[s].planned += 1;
      if (e.day > lastDay) continue;
      planned += 1;
      if ((e.id && byEntry.has(e.id)) || byKey.has(`${e.customer_id}|${e.day}`)) planDone += 1;
    }
  }
  for (const s of Object.keys(seg) as Segment[]) {
    const x = seg[s];
    x.workingDays = segDays[s].size;
    x.perDay = x.workingDays ? x.reported / x.workingDays : 0;
    x.coverage = pct(x.covered, x.count);
    x.coveragePlan = pct(x.reported, x.planned);
  }

  const targetedList = list.filter((c) => c.monthly_target > 0);
  const classAList = targetedList.filter((c) => c.class === "A");
  const classAReached = classAList.filter((c) => (per.get(c.id) || 0) >= c.monthly_target).length;
  const atTarget = targetedList.filter((c) => (per.get(c.id) || 0) >= c.monthly_target).length;
  const requested = seg.hcp.requested + seg.hco.requested + seg.pharmacy.requested;
  const reported = seg.hcp.reported + seg.hco.reported + seg.pharmacy.reported;
  const covered = list.filter((c) => (per.get(c.id) || 0) > 0).length;
  const grades = { A: 0, B: 0, C: 0 } as Record<"A" | "B" | "C", number>;
  for (const c of list) if (c.class in grades) grades[c.class as "A" | "B" | "C"] += 1;

  return {
    values: {
      hcpCount: seg.hcp.count,
      hcoCount: seg.hco.count,
      pharmacyCount: seg.pharmacy.count,
      hcpCalls: seg.hcp.perDay,
      hcoCalls: seg.hco.perDay,
      pharmacyCalls: seg.pharmacy.perDay,
      coverage: pct(covered, list.length),
      frequency: pct(atTarget, targetedList.length),
      classA: pct(classAReached, classAList.length),
      fieldDays: days.size,
      plan: pct(planDone, planned),
      gps: pct(flagged, rv.length),
    },
    seg,
    detail: {
      listSize: list.length,
      visits: rv.length,
      covered,
      requested,
      reported,
      targeted: targetedList.length,
      atTarget,
      classA: classAList.length,
      classAReached,
      planned,
      planDone,
      flagged,
      doubleVisits: rv.filter((v) => v.joint_with).length,
      coachingDays: coachDays.size,
      grades,
    },
  };
}

/** One row in the layout of the MR Scorecard export. */
export function scorecardRow(name: string, line: string, k: RepKpis, t: Targets): Record<string, string | number> {
  const p = (n: number) => `${n.toFixed(1)}%`;
  const s = k.seg;
  return {
    MRName: name,
    Line: line,
    RequestedWorkingDays: t.field_days ?? "",
    ActualWorkingDays: k.values.fieldDays,
    HCOWorkingDays: s.hco.workingDays,
    HCPWorkingDays: s.hcp.workingDays,
    HCO: Number(s.hco.perDay.toFixed(2)),
    HCP: Number(s.hcp.perDay.toFixed(2)),
    Pharmacy: Number(s.pharmacy.perDay.toFixed(2)),
    HCOCount: s.hco.count,
    HCPCount: s.hcp.count,
    PharmacyCount: s.pharmacy.count,
    CustomerCoverage: p(k.values.coverage),
    HCOCoverage: p(s.hco.coverage),
    HCPCoverage: p(s.hcp.coverage),
    PharmacyCoverage: p(s.pharmacy.coverage),
    CoverageHCOPlan: p(s.hco.coveragePlan),
    CoverageHCPPlan: p(s.hcp.coveragePlan),
    CoveragePharmacyPlan: p(s.pharmacy.coveragePlan),
    HCORequested: s.hco.requested,
    HCOPlanned: s.hco.planned,
    HCOReported: s.hco.reported,
    HCPRequested: s.hcp.requested,
    HCPPlanned: s.hcp.planned,
    HCPReported: s.hcp.reported,
    PharmacyRequested: s.pharmacy.requested,
    PharmacyPlanned: s.pharmacy.planned,
    PharmacyReported: s.pharmacy.reported,
    GradeA: k.detail.grades.A,
    GradeB: k.detail.grades.B,
    GradeC: k.detail.grades.C,
    CoachingDays: k.detail.coachingDays,
    DoubleVisits: k.detail.doubleVisits,
    GPSFlags: p(k.values.gps),
  };
}

/** 0..1 how much of the target is reached (null when there is no target). */
export function achievement(def: KpiDef, value: number, target: number | null | undefined): number | null {
  if (target === null || target === undefined) return null;
  if (def.kind === "max") {
    if (value <= target) return 1;
    return target <= 0 ? 0 : Math.max(0, target / value);
  }
  if (target <= 0) return 1;
  return Math.min(1, value / target);
}

/** Average achievement of the KPIs that have a target, 0..100 (null when no targets are set). */
export function kpiScore(k: RepKpis, t: Targets): number | null {
  const parts = KPI_DEFS.map((d) => achievement(d, k.values[d.key], t[d.target])).filter((x): x is number => x !== null);
  return parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) : null;
}

export const fmtKpi = (d: KpiDef, v: number) => `${d.decimals ? v.toFixed(d.decimals) : Math.round(v)}${d.unit}`;

/** true when `leaderId` is above `repId` in the hierarchy (or is the Admin). Pass staff as a Map by user_id when checking many reps. */
export function leadsRep(leaderId: string, leaderRole: string, repId: string, staff: StaffLite[] | Map<string, StaffLite>): boolean {
  if (leaderRole === "Admin") return true;
  if (leaderRole !== "District Manager" && leaderRole !== "Line Sales Manager") return false;
  const byId = staff instanceof Map ? staff : new Map(staff.map((s) => [s.user_id, s]));
  let cur = byId.get(repId)?.manager_id;
  for (let i = 0; cur && i < 8; i++) {
    if (cur === leaderId) return true;
    cur = byId.get(cur)?.manager_id;
  }
  return false;
}

export const kpiService = {
  async targets(): Promise<TargetRow[]> {
    const { data, error } = await need().from("lx_kpi_targets").select("*");
    if (error) throw new Error(error.message);
    return (data as TargetRow[]) || [];
  },
  async saveTargets(repId: string | null, t: Targets): Promise<void> {
    const { error } = await need().rpc("lx_kpi_target_save", { p_rep: repId, p_t: t });
    if (error) throw new Error(error.message);
  },
  async reviews(month: string): Promise<KpiReview[]> {
    const { data, error } = await need().from("lx_kpi_reviews").select("*").eq("month", month);
    if (error) throw new Error(error.message);
    return (data as KpiReview[]) || [];
  },
  async saveReview(repId: string, month: string, score: number | null, kpis: Record<string, unknown>, comment: string): Promise<void> {
    const { error } = await need().rpc("lx_kpi_review_save", { p_rep: repId, p_month: month, p_score: score, p_kpis: kpis, p_comment: comment });
    if (error) throw new Error(error.message);
  },
};

/** Working days (every day but Friday) from start to end, both YYYY-MM-DD and inclusive. */
export function workingDaysBetween(start: string, end: string): number {
  let n = 0;
  for (let d = new Date(`${start}T00:00:00Z`); d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 5) n += 1;
  return n;
}
