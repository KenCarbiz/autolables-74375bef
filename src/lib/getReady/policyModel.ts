// Client mirror of get_ready_policy_set's validation (20261207070000). The
// server is the authority; this only stops an obviously bad save early.

export const POLICY_DEPARTMENTS = ["service", "approval", "detail", "vendor"] as const;
export type PolicyDepartment = (typeof POLICY_DEPARTMENTS)[number];
export const POLICY_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type PolicyDay = (typeof POLICY_DAYS)[number];
export type ClockBasis = "calendar" | "business";

export interface PolicyTarget { hours: number; basis: ClockBasis; after?: "service_release" }

export interface GetReadyPolicy {
  configured: boolean;
  timezone: string;
  business_hours: Partial<Record<PolicyDay, [string, string]>>;
  holidays: string[];
  targets: Record<PolicyDepartment, PolicyTarget>;
  assignees: Partial<Record<PolicyDepartment, string[]>>;
  escalation: {
    level2_after_hours: number;
    level2_basis: ClockBasis;
    level2_roles: string[];
    level1_users: Partial<Record<PolicyDepartment, string[]>>;
    level2_users: string[];
  };
  install_before_delivery: boolean;
  can_edit?: boolean;
  members?: Array<{ user_id: string; role: string }>;
}

export const DEPARTMENT_TARGET_LABEL: Record<PolicyDepartment, string> = {
  service: "Service inspection",
  approval: "Manager approval",
  detail: "Detail (after service releases the car)",
  vendor: "Outside vendor",
};

export const DAY_LABEL: Record<PolicyDay, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

export const LEVEL2_ROLE_OPTIONS = ["general_manager", "gsm", "owner", "used_car_manager", "service_manager", "inventory_manager"] as const;

const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validatePolicy(p: GetReadyPolicy): string | null {
  for (const d of POLICY_DAYS) {
    const w = p.business_hours[d];
    if (!w) continue;
    if (!TIME.test(w[0]) || !TIME.test(w[1]) || w[0] >= w[1]) return `${DAY_LABEL[d]}: opening time must be before closing time.`;
  }
  if (!Object.values(p.business_hours).some(Boolean)) return "Open at least one day a week, or business-hour deadlines can never come due.";
  if (p.holidays.length > 60) return "Up to 60 holidays.";
  if (p.holidays.some((h) => !DATE.test(h))) return "Holidays must be dates.";
  for (const d of POLICY_DEPARTMENTS) {
    const t = p.targets[d];
    if (!t || !Number.isFinite(t.hours) || t.hours <= 0 || t.hours > 720) return `${DEPARTMENT_TARGET_LABEL[d]}: target must be between 1 and 720 hours.`;
  }
  const l2 = p.escalation.level2_after_hours;
  if (!Number.isFinite(l2) || l2 < 1 || l2 > 168) return "Escalate to the general manager after 1 to 168 hours.";
  if (p.escalation.level2_users.length === 0 && p.escalation.level2_roles.length === 0) return "Choose who hears about the second escalation.";
  return null;
}

export function toPayload(p: GetReadyPolicy): Record<string, unknown> {
  const business_hours: Record<string, [string, string]> = {};
  for (const d of POLICY_DAYS) { const w = p.business_hours[d]; if (w) business_hours[d] = w; }
  const targets: Record<string, PolicyTarget> = {};
  for (const d of POLICY_DEPARTMENTS) {
    const t = p.targets[d];
    targets[d] = d === "detail" ? { hours: t.hours, basis: t.basis, after: "service_release" } : { hours: t.hours, basis: t.basis };
  }
  const nonEmpty = (m: Partial<Record<PolicyDepartment, string[]>>) =>
    Object.fromEntries(Object.entries(m).filter(([, v]) => Array.isArray(v) && v.length > 0));
  return {
    timezone: p.timezone,
    business_hours,
    holidays: [...new Set(p.holidays)].sort(),
    targets,
    assignees: nonEmpty(p.assignees),
    escalation: {
      level2_after_hours: p.escalation.level2_after_hours,
      level2_basis: p.escalation.level2_basis,
      level2_roles: p.escalation.level2_roles,
      level1_users: nonEmpty(p.escalation.level1_users),
      level2_users: p.escalation.level2_users,
    },
    install_before_delivery: p.install_before_delivery,
  };
}

export const POLICY_ERROR: Record<string, string> = {
  not_authorized: "Only the owner, an admin or the general manager can change the Get Ready policy.",
  invalid_timezone: "Choose a valid time zone.",
  assignee_not_a_member: "One of the people chosen is no longer an active member of this store.",
  escalation_recipient_not_a_member: "One of the escalation recipients is no longer an active member of this store.",
  invalid_escalation_threshold: "Escalate to the general manager after 1 to 168 hours.",
};

export function policyErrorMessage(raw: string): string {
  const code = raw.split(":")[0].trim();
  return POLICY_ERROR[code] || (code.startsWith("invalid_") ? "One of the settings is not valid. Nothing was saved." : "The policy could not be saved. Nothing was changed.");
}
