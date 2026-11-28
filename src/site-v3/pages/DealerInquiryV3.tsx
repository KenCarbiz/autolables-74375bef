import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Benefits, Callout, Intro, SiteV3Seo } from "../primitives";
import { siteV3Routes } from "../routes";
import {
  buildInquiryRow,
  inquiryFieldOrder,
  inquiryPrefill,
  validateInquiry,
  workflowInterestLabel,
  workflowInterests,
  type InquiryFieldKey,
  type InquiryForm,
  type WorkflowInterest,
} from "../inquiryIntake";
import { pricingPlanName } from "../pricingPlans";
import "../inquiry.css";

const emptyForm: InquiryForm = {
  full_name: "",
  email: "",
  dealership_name: "",
  phone: "",
  interest: "",
  plan: "",
  website: "",
};

const FAILURE = "We couldn’t send your inquiry. Try again or email";

type TextField = "full_name" | "email" | "dealership_name" | "phone" | "website";

export default function DealerInquiryV3() {
  const [searchParams] = useSearchParams();
  const search = searchParams.toString();
  const [form, setForm] = useState<InquiryForm>(() => ({ ...emptyForm, ...inquiryPrefill(searchParams) }));
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<InquiryFieldKey, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const dealershipRef = useRef<HTMLInputElement>(null);
  const uid = useId();
  const id = (key: string) => `${uid}-${key}`;

  useEffect(() => {
    setForm((current) => ({ ...current, ...inquiryPrefill(new URLSearchParams(search)) }));
  }, [search]);

  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const setText = (key: TextField, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (key !== "phone" && key !== "website" && fieldErrors[key]) {
      setFieldErrors((current) => ({ ...current, [key]: undefined }));
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    if (form.website) {
      setDone(true);
      return;
    }
    const errors = validateInquiry(form);
    const first = inquiryFieldOrder.find((key) => errors[key]);
    if (first) {
      setFieldErrors(errors);
      setError("Please complete the highlighted fields.");
      ({ full_name: nameRef, email: emailRef, dealership_name: dealershipRef })[first].current?.focus();
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    let failed: boolean;
    try {
      const { error: insertError } = await supabase
        .from("waitlist_signups")
        .insert(buildInquiryRow(form, typeof navigator !== "undefined" ? navigator.userAgent : null));
      failed = Boolean(insertError);
    } catch {
      failed = true;
    }
    setSubmitting(false);
    if (failed) {
      setError(FAILURE);
      return;
    }
    setDone(true);
  };

  const fieldProps = (key: InquiryFieldKey) => ({
    id: id(key),
    "aria-invalid": fieldErrors[key] ? true : undefined,
    "aria-describedby": fieldErrors[key] ? id(`${key}-error`) : undefined,
  });

  const fieldError = (key: InquiryFieldKey) =>
    fieldErrors[key] ? (
      <span className="inquiry-error" id={id(`${key}-error`)}>
        {fieldErrors[key]}
      </span>
    ) : null;

  return (
    <main className="page detail inquiry">
      <SiteV3Seo
        title="Dealer Inquiry — AutoLabels"
        description="Tell us where your store wants to start with AutoLabels: documents, installation evidence and customer choices, or the used-inventory reconditioning rollout."
        path={siteV3Routes.inquiry}
      />
      <Intro eyebrow="DEALER INQUIRY" title="Let’s connect your vehicle workflow.">
        Tell us where your store wants to start. We’ll help define the appropriate scope and rollout.
      </Intro>
      <section className="inquiry-layout">
        <div className="copy">
          <h2>
            From vehicle documents
            <br /> to a connected record.
          </h2>
          <Benefits
            items={[
              ["file", "Start with the documents", "Window stickers, Buyers Guides and new + used addendums."],
              ["camera", "Connect proof and customer choices", "Installation records, price presentation and product elections."],
              ["service", "Plan for reconditioning", "Register interest in the upcoming used-inventory workflow."],
            ]}
          />
          <Callout title="A clear first conversation.">
            Confirm inventory setup, plan scope and module availability for your rooftop.
          </Callout>
        </div>
        {done ? (
          <div className="inquiry-done" role="status">
            <span className="eyebrow">INQUIRY RECEIVED</span>
            <h2 ref={doneRef} tabIndex={-1}>
              Thank you. We have your inquiry.
            </h2>
            <p>
              The AutoLabels team will follow up{form.email.trim() ? ` at ${form.email.trim().toLowerCase()}` : ""} about
              scope and rollout for {form.dealership_name.trim() || "your store"}.
            </p>
            <dl>
              <div>
                <dt>Workflow interest</dt>
                <dd>{workflowInterestLabel(form.interest)}</dd>
              </div>
              {form.plan ? (
                <div>
                  <dt>Plan interest</dt>
                  <dd>{pricingPlanName(form.plan)}</dd>
                </div>
              ) : null}
            </dl>
            <p className="fineprint">This inquiry does not enroll you in marketing texts.</p>
          </div>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={submitting || undefined}>
            <div className="inquiry-hp" aria-hidden="true">
              <label htmlFor={id("website")}>Website</label>
              <input
                id={id("website")}
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={(event) => setText("website", event.target.value)}
              />
            </div>
            <span className="eyebrow">REQUEST A DEMO</span>
            <h2>Tell us about your store.</h2>
            <div className="inquiry-field">
              <label htmlFor={id("full_name")}>Full name</label>
              {fieldError("full_name")}
              <input
                ref={nameRef}
                {...fieldProps("full_name")}
                name="name"
                required
                autoComplete="name"
                placeholder="Your name"
                value={form.full_name}
                onChange={(event) => setText("full_name", event.target.value)}
              />
            </div>
            <div className="inquiry-field">
              <label htmlFor={id("email")}>Work email</label>
              {fieldError("email")}
              <input
                ref={emailRef}
                {...fieldProps("email")}
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@dealership.com"
                value={form.email}
                onChange={(event) => setText("email", event.target.value)}
              />
            </div>
            <div className="inquiry-field">
              <label htmlFor={id("dealership_name")}>Dealership</label>
              {fieldError("dealership_name")}
              <input
                ref={dealershipRef}
                {...fieldProps("dealership_name")}
                name="organization"
                required
                autoComplete="organization"
                placeholder="Dealership or group"
                value={form.dealership_name}
                onChange={(event) => setText("dealership_name", event.target.value)}
              />
            </div>
            <div className="form-pair">
              <div className="inquiry-field">
                <label htmlFor={id("phone")}>
                  Phone <small>Optional</small>
                </label>
                <input
                  id={id("phone")}
                  name="tel"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="Phone number"
                  value={form.phone}
                  onChange={(event) => setText("phone", event.target.value)}
                />
              </div>
              <div className="inquiry-field">
                <label htmlFor={id("interest")}>Workflow interest</label>
                <select
                  id={id("interest")}
                  name="interest"
                  value={form.interest}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, interest: event.target.value as WorkflowInterest | "" }))
                  }
                >
                  <option value="">Help me choose</option>
                  {workflowInterests.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {form.plan ? (
              <p className="inquiry-plan">
                <span>
                  Plan interest: <b>{pricingPlanName(form.plan)}</b>
                </span>
                <button type="button" onClick={() => setForm((current) => ({ ...current, plan: "" }))}>
                  Remove plan interest
                </button>
              </p>
            ) : null}
            <p className="fineprint">Sent to the AutoLabels team so we can follow up about your store.</p>
            <div className={error ? "form-status is-error" : "form-status"} role="status" aria-live="polite">
              {submitting ? "Sending your inquiry…" : error}
              {error === FAILURE ? (
                <>
                  {" "}
                  <a href="mailto:hello@autolabels.io">hello@autolabels.io</a>.
                </>
              ) : null}
            </div>
            <button className="button" type="submit" disabled={submitting}>
              {submitting ? "Sending…" : "Send inquiry"}
            </button>
            <p className="fineprint">
              Review our{" "}
              <a href="/privacy" target="_blank" rel="noopener">
                Privacy Policy
              </a>{" "}
              and{" "}
              <a href="/terms" target="_blank" rel="noopener">
                Terms
              </a>
              . This request does not enroll you in marketing texts.
            </p>
          </form>
        )}
      </section>
    </main>
  );
}
