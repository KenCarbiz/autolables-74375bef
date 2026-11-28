import type { TablesInsert } from "@/integrations/supabase/types";
import { isPricingPlanKey, pricingPlanName, type PricingPlanKey } from "./pricingPlans";

export const INQUIRY_SOURCE = "site_v3_dealer_inquiry";

export const workflowInterests = [
  { value: "documents", label: "Documents & stickers" },
  { value: "evidence", label: "Evidence & customer choices" },
  { value: "recon", label: "Used inventory & recon" },
] as const;

export type WorkflowInterest = (typeof workflowInterests)[number]["value"];

export const isWorkflowInterest = (value: string | null): value is WorkflowInterest =>
  workflowInterests.some((option) => option.value === value);

export type InquiryForm = {
  full_name: string;
  email: string;
  dealership_name: string;
  phone: string;
  interest: WorkflowInterest | "";
  plan: PricingPlanKey | "";
  website: string;
};

export type InquiryFieldKey = "full_name" | "email" | "dealership_name";

export const inquiryFieldOrder: readonly InquiryFieldKey[] = ["full_name", "email", "dealership_name"];

export function inquiryPrefill(search: URLSearchParams): Pick<InquiryForm, "interest" | "plan"> {
  const interest = search.get("interest");
  const plan = search.get("plan");
  return {
    interest: isWorkflowInterest(interest) ? interest : "",
    plan: isPricingPlanKey(plan) ? plan : "",
  };
}

export function validateInquiry(form: InquiryForm): Partial<Record<InquiryFieldKey, string>> {
  const errors: Partial<Record<InquiryFieldKey, string>> = {};
  if (!form.full_name.trim()) errors.full_name = "Enter your full name.";
  const email = form.email.trim();
  if (!email) errors.email = "Enter your work email.";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "Enter a valid work email.";
  if (!form.dealership_name.trim()) errors.dealership_name = "Enter your dealership name.";
  return errors;
}

export const workflowInterestLabel = (interest: WorkflowInterest | ""): string =>
  workflowInterests.find((option) => option.value === interest)?.label ?? "Help me choose";

export function inquiryNotes(form: Pick<InquiryForm, "interest" | "plan">): string {
  const lines = [`Workflow interest: ${workflowInterestLabel(form.interest)}`];
  if (form.plan) lines.push(`Plan interest: ${pricingPlanName(form.plan)}`);
  return lines.join("\n");
}

export function buildInquiryRow(form: InquiryForm, userAgent: string | null): TablesInsert<"waitlist_signups"> {
  return {
    full_name: form.full_name.trim(),
    email: form.email.trim().toLowerCase(),
    phone: form.phone.trim() || null,
    dealership_name: form.dealership_name.trim(),
    notes: inquiryNotes(form),
    source: INQUIRY_SOURCE,
    user_agent: userAgent,
  };
}
