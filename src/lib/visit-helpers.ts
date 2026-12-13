import type { PlanEntry } from "@/lib/weekly-plan.service";

/** window event: open the visit form for a customer, detail = { customerId, entry? } */
export const OPEN_VISIT_EVENT = "larenex:open-visit";
export function openVisitFor(customerId: string | null, entry?: PlanEntry) {
  window.dispatchEvent(new CustomEvent(OPEN_VISIT_EVENT, { detail: { customerId, entry } }));
}
/** A check-in further than this from the customer's saved location is flagged. */
export const FAR_FROM_CUSTOMER_M = 300;
