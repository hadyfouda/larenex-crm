/**
 * Medical Rep weekly plan: which customers the rep will visit each day.
 * Reads use RLS (rep: own plans; managers: their team; Admin / Business Unit: all).
 * Writes go through lx_plan_save (rep) and lx_plan_review (the rep's manager).
 */
import { need, cleanError as clean } from "./supabase";
import { fetchAll } from "./fetch-all";

export type PlanStatus = "draft" | "submitted" | "approved" | "returned";

export interface PlanEntry {
  id?: string;
  day: string; // YYYY-MM-DD
  brick: string;
  customer_id: string | null;
  place_name: string;
  purpose: string | null;
  time_from: string | null; // HH:MM:SS
  time_to: string | null;
  note: string | null;
  /** set when the visit was moved from another day (MR Daily Report > Multiple Transfer) */
  transferred_from?: string | null;
  transfer_reason?: string | null;
}

export const TRANSFER_REASONS = [
  "Customer not available",
  "Clinic / pharmacy closed",
  "Customer on vacation",
  "Not enough time",
  "Meeting / training",
  "Sick leave / day off",
  "Transport problem",
  "Other",
];

export interface WeeklyPlan {
  id: string;
  rep_id: string;
  rep_name: string;
  week_start: string;
  status: PlanStatus;
  submitted_at: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  entries: PlanEntry[];
}

export const PLAN_PURPOSES = ["Detailing visit", "Follow-up", "Pharmacy visit", "Hospital visit", "Double visit", "Activity", "Training", "Other"];

export const STATUS_LABEL: Record<PlanStatus, string> = {
  draft: "Draft",
  submitted: "Waiting for approval",
  approved: "Approved",
  returned: "Returned for changes",
};

// ---------------------------------------------------------------- dates (the week starts on Saturday, Cairo time)

/** Today's date in Cairo as YYYY-MM-DD. */
export function todayCairo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
}

const toUtc = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(iso: string, n: number): string {
  return fromUtc(toUtc(iso) + n * 86_400_000);
}

/** The Saturday on or before the given date. */
export function weekStartOf(iso: string): string {
  const dow = new Date(toUtc(iso)).getUTCDay(); // 0 = Sunday ... 6 = Saturday
  return addDays(iso, -((dow + 1) % 7));
}

export const currentWeekStart = () => weekStartOf(todayCairo());

export function weekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function dayLabel(iso: string): string {
  return new Date(toUtc(iso)).toLocaleDateString("en-GB", { weekday: "long", day: "2-digit", month: "short", timeZone: "UTC" });
}

export function weekLabel(weekStart: string): string {
  const f = (iso: string) => new Date(toUtc(iso)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
  return `${f(weekStart)} – ${f(addDays(weekStart, 6))}`;
}

export const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

// ---------------------------------------------------------------- service

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const weeklyPlanService = {
  /** Plans of one week that the signed-in user may see. */
  async list(weekStart: string, untilWeekStart?: string): Promise<WeeklyPlan[]> {
    const { data, error } = await fetchAll<any>((f, t) => {
      const q = need().from("lx_weekly_plans").select("*, lx_plan_entries(*)");
      return (untilWeekStart ? q.gte("week_start", weekStart).lte("week_start", untilWeekStart) : q.eq("week_start", weekStart))
        .order("rep_name")
        .order("id")
        .range(f, t);
    });
    if (error) throw new Error(clean(error.message));
    return (data || []).map((p: any) => ({
      id: p.id,
      rep_id: p.rep_id,
      rep_name: p.rep_name,
      week_start: p.week_start,
      status: p.status,
      submitted_at: p.submitted_at,
      reviewed_by_name: p.reviewed_by_name,
      reviewed_at: p.reviewed_at,
      review_note: p.review_note,
      entries: ((p.lx_plan_entries || []) as PlanEntry[]).sort(
        (a, b) => a.day.localeCompare(b.day) || (a.time_from || "").localeCompare(b.time_from || "")
      ),
    }));
  },

  async save(weekStart: string, entries: PlanEntry[], submit: boolean): Promise<void> {
    // an entry loaded from the database keeps its id, so it is updated in place
    // (visits made against it keep their link); entries without an id are added
    const payload = entries.map((e) => ({
      ...(e.id && UUID_RE.test(e.id) ? { id: e.id } : {}),
      day: e.day,
      brick: e.brick,
      customer_id: e.customer_id || "",
      place_name: e.place_name,
      purpose: e.purpose || "",
      time_from: e.time_from || "",
      time_to: e.time_to || "",
      note: e.note || "",
    }));
    const { error } = await need().rpc("lx_plan_save", { p_week: weekStart, p_entries: payload, p_submit: submit });
    if (error) throw new Error(clean(error.message));
  },

  /** Move planned visits that were not made to a new day and time, with a reason. */
  async transfer(items: { entry_id: string; day: string; time_from?: string | null; reason: string }[]): Promise<number> {
    const { data, error } = await need().rpc("lx_plan_transfer", { p_items: items });
    if (error) throw new Error(clean(error.message));
    return Number(data) || 0;
  },
  async review(planId: string, decision: "approved" | "returned", note?: string): Promise<void> {
    const { error } = await need().rpc("lx_plan_review", { p_plan: planId, p_decision: decision, p_note: note || null });
    if (error) throw new Error(clean(error.message));
  },
};
