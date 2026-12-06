/**
 * Roles & permissions for Larenex CRM.
 *
 * Single source of truth for WHO can do WHAT in the interface.
 * The database enforces the same rules (lx_staff.role CHECK, Row Level Security, lx_* functions).
 */

export const STAFF_ROLES = ["Admin", "Medical Rep", "District Manager", "Line Sales Manager", "Product Manager", "Business Unit"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

export type Capability =
  | "manage_staff" // create users, roles, managers, bricks, reset passwords
  | "manage_setup" // products, bricks, company settings
  | "view_overview" // KPIs dashboard
  | "view_customers" // doctors, pharmacies, hospitals in scope
  | "edit_customers" // add / edit customers in own bricks
  | "make_visits" // GPS check-in / check-out with a call report
  | "view_visits" // visit reports of self / team / company
  | "write_weekly_plan" // Medical Rep: writes the weekly plan
  | "review_weekly_plan" // managers: approve / return their reps' plans
  | "view_weekly_plans"
  | "view_attendance" // team field days from the visits (first in, last out, GPS)
  | "hold_samples" // has in-hand samples (Medical Rep)
  | "manage_samples" // Admin: issue / correct reps' samples
  | "view_samples"
  | "request_activities" // round tables, medical days ...
  | "approve_activities"
  | "view_activities"
  | "view_kpis" // monthly KPIs against targets (reps see their own)
  | "view_sales" // sales vs. target (reps see their own)
  | "import_sales" // Admin: upload the monthly sales sheet
  | "export_reports";

export const ROLE_CAPABILITIES: Record<StaffRole, readonly Capability[]> = {
  // an Admin can also do all the field work (useful before the company has reps)
  Admin: [
    "manage_staff",
    "manage_setup",
    "import_sales",
    "view_overview",
    "view_customers",
    "edit_customers",
    "make_visits",
    "view_visits",
    "write_weekly_plan",
    "review_weekly_plan",
    "view_weekly_plans",
    "view_attendance",
    "hold_samples",
    "manage_samples",
    "view_samples",
    "request_activities",
    "approve_activities",
    "view_activities",
    "view_kpis",
    "view_sales",
    "export_reports",
  ],
  "Medical Rep": [
    "view_overview",
    "view_customers",
    "edit_customers",
    "make_visits",
    "view_visits",
    "write_weekly_plan",
    "view_weekly_plans",
    "hold_samples",
    "view_samples",
    "request_activities",
    "view_activities",
    "view_kpis",
    "view_sales",
    "export_reports",
  ],
  "District Manager": [
    "view_overview",
    "view_customers",
    "edit_customers",
    "make_visits",
    "view_visits",
    "review_weekly_plan",
    "view_weekly_plans",
    "view_attendance",
    "view_samples",
    "request_activities",
    "approve_activities",
    "view_activities",
    "view_kpis",
    "view_sales",
    "export_reports",
  ],
  "Line Sales Manager": [
    "view_overview",
    "view_customers",
    "make_visits",
    "view_visits",
    "review_weekly_plan",
    "view_weekly_plans",
    "view_attendance",
    "view_samples",
    "approve_activities",
    "view_activities",
    "view_kpis",
    "view_sales",
    "export_reports",
  ],
  "Product Manager": ["view_overview", "view_customers", "view_visits", "view_activities", "view_sales", "export_reports"],
  "Business Unit": ["view_overview", "view_customers", "view_visits", "view_weekly_plans", "view_attendance", "view_activities", "view_kpis", "view_sales", "export_reports"],
};

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function can(role: StaffRole | null | undefined, capability: Capability): boolean {
  return !!role && ROLE_CAPABILITIES[role].includes(capability);
}

/** Admin, Product Manager and Business Unit see the whole company; the others their own team and bricks. */
export function seesAll(role: StaffRole | null | undefined): boolean {
  return role === "Admin" || role === "Product Manager" || role === "Business Unit";
}

export const ROLE_LABELS: Record<StaffRole, { description: string }> = {
  Admin: { description: "Full access: users, products, bricks, samples, settings, and all field work (customers, plans, visits)" },
  "Medical Rep": { description: "Own bricks: customers, weekly plan, GPS visits, samples, activity requests" },
  "District Manager": { description: "Leads reps: approves plans and activities, sees team visits and field days" },
  "Line Sales Manager": { description: "Leads District Managers and their teams; read-mostly" },
  "Product Manager": { description: "Company-wide visits and product feedback; read-only" },
  "Business Unit": { description: "Company-wide KPIs, plans and field activity; read-only" },
};

/** Roles that work in bricks (otherwise they see no customers). Managers inherit their team's bricks. */
export function roleNeedsBricks(role: StaffRole): boolean {
  return role === "Medical Rep";
}

/** Roles that report to a manager. */
export function roleHasManager(role: StaffRole): boolean {
  return role === "Medical Rep" || role === "District Manager" || role === "Line Sales Manager";
}

/** Who can be the manager of a given role. */
export function managerRolesFor(role: StaffRole): StaffRole[] {
  if (role === "Medical Rep") return ["District Manager", "Line Sales Manager"];
  if (role === "District Manager") return ["Line Sales Manager", "Admin"];
  if (role === "Line Sales Manager") return ["Admin"];
  return [];
}
