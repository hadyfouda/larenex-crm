/** Larenex CRM data types (mirror of supabase/migrations). */

export type CustomerType = "doctor" | "pharmacy" | "hospital" | "clinic" | "medical_center" | "distributor" | "other";
export type CustomerClass = "A" | "B" | "C";

export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = {
  doctor: "Doctor",
  pharmacy: "Pharmacy",
  hospital: "Hospital",
  clinic: "Clinic",
  medical_center: "Medical Center",
  distributor: "Distributor",
  other: "Other",
};

export const SPECIALTIES = [
  "General Practice",
  "Internal Medicine",
  "Cardiology",
  "Endocrinology",
  "Pediatrics",
  "Gynecology",
  "Orthopedics",
  "Neurology",
  "Psychiatry",
  "Dermatology",
  "ENT",
  "Ophthalmology",
  "Urology",
  "Gastroenterology",
  "Chest",
  "Surgery",
  "Dentistry",
  "Pharmacist",
  "Other",
];

/** Default visits per month by class (used when a customer is created). */
export const CLASS_TARGET: Record<CustomerClass, number> = { A: 4, B: 2, C: 1 };

export interface Customer {
  id: string;
  customer_type: CustomerType;
  name: string;
  specialty: string;
  class: CustomerClass;
  brick: string;
  address: string;
  phone: string;
  /** Saved location: set by the first good GPS visit; only an Admin can change or clear it. */
  lat: number | null;
  lng: number | null;
  location_set_at?: string | null;
  location_accuracy_m?: number | null;
  monthly_target: number;
  notes: string;
  active: boolean;
  created_at: string;
}

export interface Product {
  id: string;
  name: string;
  company: string;
  is_competitor: boolean;
  /** a giveaway that can be chosen as the visit's gift */
  is_gift?: boolean;
  category: string;
  unit_price: number | null;
  active: boolean;
  /** the product's line (lx_lines.id) */
  line_id?: string | null;
  /** product code as written in the sales report */
  code?: string;
}

export interface Line {
  id: string;
  name: string;
  active: boolean;
}

export interface Brick {
  name: string;
  region: string;
  sector: string;
}

export type VisitOutcome = "positive" | "neutral" | "negative" | "not_met";

export const OUTCOME_LABEL: Record<VisitOutcome, string> = {
  positive: "Positive",
  neutral: "Neutral",
  negative: "Negative",
  not_met: "Customer not met",
};

export interface Visit {
  id: string;
  user_id: string;
  staff_name: string;
  staff_role: string;
  customer_id: string | null;
  place_name: string;
  brick: string | null;
  plan_entry_id: string | null;
  joint_with: string | null;
  check_in_at: string;
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy_m: number | null;
  check_out_at: string | null;
  check_out_lat: number | null;
  check_out_lng: number | null;
  check_out_accuracy_m: number | null;
  products: string[];
  feedback: string | null;
  next_step: string | null;
  outcome: VisitOutcome | null;
  /** Metres between check-in and the customer's saved location (null: no GPS or no saved location yet). */
  distance_m?: number | null;
  /** This visit saved the customer's location (first good GPS visit). */
  set_location?: boolean;
  /** extra products communicated beyond the main ones */
  extra_products?: string[];
  extra_reason?: ExtraReason | null;
  /** HCPs met during an HCO / pharmacy visit */
  related_hcps?: string[];
  coaching?: Coaching | null;
  gift_id?: string | null;
  actions?: string[];
}

export type ExtraReason = "not_targeted_specialty" | "not_enough_time";
export const EXTRA_REASON_LABEL: Record<ExtraReason, string> = { not_targeted_specialty: "Not targeted speciality", not_enough_time: "I didn't find enough time" };
export type Coaching = "none" | "DM" | "LSM" | "others";
export const COACHING_LABEL: Record<Coaching, string> = { none: "None", DM: "DM", LSM: "LSM", others: "Others" };
export const VISIT_ACTIONS = [
  "Follow-up visit",
  "Send medical information",
  "Send study / reprint",
  "Invite to round table",
  "Invite to medical day",
  "Arrange speaker program",
  "Sample request",
  "Stock / availability issue",
  "Price issue",
  "Complaint",
  "Other",
];

export type SampleReason = "issued" | "given" | "returned" | "correction";

export interface SampleMove {
  id: string;
  rep_id: string;
  product_id: string;
  qty: number;
  reason: SampleReason;
  visit_id: string | null;
  customer_id: string | null;
  note: string | null;
  created_at: string;
}

export const ACTIVITY_TYPES = ["Round table", "Medical day", "Pharmacy day", "Conference", "Lecture", "Other"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export type ActivityStatus = "pending" | "approved" | "rejected" | "done" | "cancelled";

export interface Activity {
  id: string;
  requested_by: string;
  requested_by_name: string;
  activity_type: ActivityType;
  title: string;
  brick: string;
  customer_id: string | null;
  planned_date: string;
  products: string[];
  expected_attendees: number | null;
  budget: number | null;
  status: ActivityStatus;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  actual_attendees: number | null;
  outcome_note: string | null;
  created_at: string;
}

export interface StaffLite {
  user_id: string;
  display_name: string;
  role: string;
  manager_id: string | null;
  bricks: string[];
  active: boolean;
  line?: string | null;
  email?: string;
}
