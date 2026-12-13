/**
 * Data access for Larenex CRM. Reads are limited by Row Level Security (role, team, bricks);
 * visit and activity decisions go through database functions.
 */
import { need, cleanError } from "./supabase";
import type { Activity, ActivityStatus, Brick, Customer, Line, Product, SampleMove, StaffLite, Visit, VisitOutcome } from "./crm.types";

const fail = (error: { message?: string } | null) => {
  if (error) throw new Error(cleanError(error.message));
};

export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
}

/** Current device position, or null if refused / unavailable (the visit is still saved, but flagged). */
export function getCurrentPosition(timeoutMs = 12000): Promise<GeoFix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 }
    );
  });
}

export function mapsLink(lat: number | null, lng: number | null): string | null {
  return lat !== null && lng !== null ? `https://www.google.com/maps?q=${lat},${lng}` : null;
}

/** Distance in meters between two points (haversine). */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

export function visitMinutes(v: Pick<Visit, "check_in_at" | "check_out_at">, now = Date.now()): number {
  const end = v.check_out_at ? Date.parse(v.check_out_at) : now;
  return Math.max(0, Math.round((end - Date.parse(v.check_in_at)) / 60000));
}

export function formatMinutes(m: number): string {
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
}

// ---------------------------------------------------------------- setup: bricks, products, settings, staff

export const setupService = {
  async bricks(): Promise<Brick[]> {
    const { data, error } = await need().from("lx_bricks").select("name, region, sector").order("region").order("name");
    fail(error);
    return (data as Brick[]) || [];
  },
  async lines(): Promise<Line[]> {
    const { data, error } = await need().from("lx_lines").select("id, name, active").order("name");
    fail(error);
    return (data as Line[]) || [];
  },
  async saveLine(l: { id?: string; name: string; active: boolean }): Promise<void> {
    const db = need().from("lx_lines");
    const row = { name: l.name.trim(), active: l.active };
    const { error } = l.id ? await db.update(row).eq("id", l.id) : await db.insert(row);
    fail(error);
  },
  async saveBrick(b: Brick, oldName?: string): Promise<void> {
    const db = need().from("lx_bricks");
    const { error } = oldName ? await db.update(b).eq("name", oldName) : await db.insert(b);
    fail(error);
  },
  async deleteBrick(name: string): Promise<void> {
    const { error } = await need().from("lx_bricks").delete().eq("name", name);
    if (error?.message?.includes("foreign key")) throw new Error("Customers still use this brick. Move them first.");
    fail(error);
  },

  async products(): Promise<Product[]> {
    const { data, error } = await need().from("lx_products").select("*").order("is_competitor").order("name");
    fail(error);
    return (data as Product[]) || [];
  },
  async saveProduct(p: Omit<Product, "id"> & { id?: string }): Promise<void> {
    const { id, ...row } = p;
    const db = need().from("lx_products");
    const { error } = id ? await db.update(row).eq("id", id) : await db.insert(row);
    fail(error);
  },

  /** Deletes a product that nothing uses yet. Returns "in_use" (and changes nothing) when visits, samples or sales targets refer to it. */
  async deleteProduct(id: string): Promise<"deleted" | "in_use"> {
    const sb = need();
    // visits keep discussed products in a uuid[] with no foreign key, so check it first
    const { count } = await sb.from("lx_visits").select("id", { count: "exact", head: true }).contains("products", [id]);
    if (count) return "in_use";
    const { error } = await sb.from("lx_products").delete().eq("id", id);
    if (error && (error.code === "23503" || error.message?.includes("foreign key"))) return "in_use";
    fail(error);
    return "deleted";
  },

  async company(companyId: string): Promise<{ name: string; admin_field_work: boolean; min_visit_products: number; logo: string | null } | null> {
    const { data } = await need().from("lx_companies").select("name, admin_field_work, min_visit_products, logo").eq("id", companyId).maybeSingle();
    return data
      ? {
          name: (data as any).name,
          admin_field_work: !!(data as any).admin_field_work,
          min_visit_products: Number((data as any).min_visit_products ?? 1),
          logo: (data as any).logo || null,
        }
      : null;
  },
  /** Company logo (small image data URL); null removes it. Platform admin: any company; company Admin: their own. */
  async saveLogo(companyId: string, logo: string | null): Promise<void> {
    const { error } = await need().rpc("lx_company_set_logo", { p_company: companyId, p_logo: logo });
    fail(error);
  },
  /** Logos of all companies (the platform admin can read every company row). */
  async logos(): Promise<Map<string, string>> {
    const { data, error } = await need().from("lx_companies").select("id, logo");
    fail(error);
    return new Map(((data as { id: string; logo: string | null }[]) || []).filter((r) => r.logo).map((r) => [r.id, r.logo!]));
  },
  async saveMinVisitProducts(n: number): Promise<void> {
    const { error } = await need().rpc("lx_company_set_min_visit_products", { p_min: n });
    fail(error);
  },
  /** Platform admin: open a client company as its Admin (logged), or go back. */
  async supportEnter(companyId: string): Promise<void> {
    const { error } = await need().rpc("lx_support_enter", { p_company: companyId });
    fail(error);
  },
  async supportExit(): Promise<void> {
    const { error } = await need().rpc("lx_support_exit");
    fail(error);
  },
  /** Support sessions in this company (read by its Admins). */
  async supportLog(companyId: string): Promise<{ id: string; user_name: string | null; started_at: string; ended_at: string | null }[]> {
    const { data, error } = await need()
      .from("lx_support_sessions")
      .select("id, user_name, started_at, ended_at")
      .eq("company_id", companyId)
      .order("started_at", { ascending: false })
      .limit(20);
    fail(error);
    return (data as any[]) || [];
  },
  async saveAdminFieldWork(on: boolean): Promise<void> {
    const { error } = await need().rpc("lx_company_set_admin_field_work", { p_on: on });
    fail(error);
  },
  async saveCompanyName(name: string): Promise<void> {
    const { error } = await need().rpc("lx_company_rename", { p_name: name });
    fail(error);
  },

  /** Staff the signed-in person may see (self, team, own manager; everyone for company-wide roles). */
  async staff(): Promise<StaffLite[]> {
    const { data, error } = await need().from("lx_staff").select("user_id, display_name, role, manager_id, bricks, active, line, email").order("display_name");
    fail(error);
    return (data as StaffLite[]) || [];
  },
};

// ---------------------------------------------------------------- customers

export const customerService = {
  async list(): Promise<Customer[]> {
    const { data, error } = await need().from("lx_customers").select("*").order("name").limit(10000);
    fail(error);
    return (data as Customer[]) || [];
  },
  async save(c: Partial<Customer> & Pick<Customer, "customer_type" | "name" | "brick">): Promise<Customer> {
    const { id } = c;
    const keys = ["customer_type", "name", "specialty", "class", "brick", "address", "phone", "lat", "lng", "monthly_target", "notes", "active"] as const;
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    for (const k of keys) if (c[k] !== undefined) payload[k] = c[k];
    const db = need().from("lx_customers");
    const { data, error } = id ? await db.update(payload).eq("id", id).select().single() : await db.insert(payload).select().single();
    fail(error);
    return data as Customer;
  },
};

// ---------------------------------------------------------------- visits

export const visitService = {
  async open(userId: string): Promise<Visit | null> {
    const { data, error } = await need().from("lx_visits").select("*").eq("user_id", userId).is("check_out_at", null).maybeSingle();
    fail(error);
    return (data as Visit) || null;
  },

  async start(p: { customerId?: string | null; placeName?: string; fix: GeoFix | null; planEntryId?: string | null; jointWith?: string | null }): Promise<Visit> {
    const { data, error } = await need().rpc("lx_visit_start", {
      p_customer_id: p.customerId || null,
      p_place_name: p.placeName || null,
      p_lat: p.fix?.lat ?? null,
      p_lng: p.fix?.lng ?? null,
      p_accuracy: p.fix?.accuracy ?? null,
      p_plan_entry_id: p.planEntryId || null,
      p_joint_with: p.jointWith || null,
    });
    fail(error);
    return data as Visit;
  },

  /** The interaction details of the open visit (saved just before lx_visit_end). */
  async details(p: {
    products: string[];
    extraProducts: string[];
    extraReason: string | null;
    relatedHcps: string[];
    coaching: string | null;
    giftId: string | null;
    actions: string[];
    met: boolean;
  }): Promise<void> {
    const { error } = await need().rpc("lx_visit_details", {
      p_products: p.products,
      p_extra_products: p.extraProducts,
      p_extra_reason: p.extraReason,
      p_related_hcps: p.relatedHcps,
      p_coaching: p.coaching,
      p_gift: p.giftId,
      p_actions: p.actions,
      p_met: p.met,
    });
    fail(error);
  },
  async end(p: {
    fix: GeoFix | null;
    products: string[];
    feedback: string;
    nextStep: string;
    outcome: VisitOutcome | null;
    samples: { product_id: string; qty: number }[];
  }): Promise<Visit> {
    const { data, error } = await need().rpc("lx_visit_end", {
      p_lat: p.fix?.lat ?? null,
      p_lng: p.fix?.lng ?? null,
      p_accuracy: p.fix?.accuracy ?? null,
      p_products: p.products,
      p_feedback: p.feedback || null,
      p_next_step: p.nextStep || null,
      p_outcome: p.outcome,
      p_samples: p.samples.filter((s) => s.qty > 0),
    });
    fail(error);
    return data as Visit;
  },

  /**
   * Visits that started in [from, to). opts.userId: only that person's visits;
   * opts.columns: fetch only these columns (the rows then carry only those fields).
   */
  async list<K extends keyof Visit = keyof Visit>(from: Date, to: Date, opts: { userId?: string; columns?: readonly K[] } = {}): Promise<Pick<Visit, K>[]> {
    let q = need()
      .from("lx_visits")
      .select(opts.columns?.length ? opts.columns.join(", ") : "*")
      .gte("check_in_at", from.toISOString())
      .lt("check_in_at", to.toISOString());
    if (opts.userId) q = q.eq("user_id", opts.userId);
    const { data, error } = await q.order("check_in_at", { ascending: false }).limit(10000);
    fail(error);
    return (data as unknown as Pick<Visit, K>[]) || [];
  },
};

// ---------------------------------------------------------------- samples

export const sampleService = {
  /** Sample ledger rows the signed-in user may see; opts.repId: only that rep's rows. */
  async moves(opts: { repId?: string } = {}): Promise<SampleMove[]> {
    let q = need().from("lx_sample_ledger").select("*");
    if (opts.repId) q = q.eq("rep_id", opts.repId);
    const { data, error } = await q.order("created_at", { ascending: false }).limit(10000);
    fail(error);
    return (data as SampleMove[]) || [];
  },
  async adminMove(p: { repId: string; productId: string; qty: number; reason: "issued" | "returned" | "correction"; note?: string; byUserId: string }): Promise<void> {
    const { error } = await need().from("lx_sample_ledger").insert({
      rep_id: p.repId,
      product_id: p.productId,
      qty: p.qty,
      reason: p.reason,
      note: p.note || null,
      created_by: p.byUserId,
    });
    fail(error);
  },
};

/** Balance per rep and product. */
export function sampleBalances(moves: SampleMove[]): Map<string, Map<string, number>> {
  const m = new Map<string, Map<string, number>>();
  for (const mv of moves) {
    const rep = m.get(mv.rep_id) || new Map<string, number>();
    rep.set(mv.product_id, (rep.get(mv.product_id) || 0) + mv.qty);
    m.set(mv.rep_id, rep);
  }
  return m;
}

// ---------------------------------------------------------------- activities

export const activityService = {
  async list(): Promise<Activity[]> {
    const { data, error } = await need().from("lx_activities").select("*").order("planned_date", { ascending: false }).limit(5000);
    fail(error);
    return (data as Activity[]) || [];
  },
  async request(a: Pick<Activity, "activity_type" | "title" | "brick" | "customer_id" | "planned_date" | "products" | "expected_attendees" | "budget"> & { requested_by_name: string }): Promise<void> {
    const { error } = await need().from("lx_activities").insert(a);
    fail(error);
  },
  async decide(id: string, decision: "approved" | "rejected", note?: string): Promise<void> {
    const { error } = await need().rpc("lx_activity_decide", { p_id: id, p_decision: decision, p_note: note || null });
    fail(error);
  },
  async close(id: string, status: Extract<ActivityStatus, "done" | "cancelled">, attendees?: number | null, note?: string): Promise<void> {
    const { error } = await need().rpc("lx_activity_close", { p_id: id, p_status: status, p_attendees: attendees ?? null, p_note: note || null });
    fail(error);
  },
};
