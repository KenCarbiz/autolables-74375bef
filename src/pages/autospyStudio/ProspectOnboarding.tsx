import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  isStudioOnboardingResult,
  validateStudioOnboardingSubmission,
  type StudioOnboardingResult,
  type StudioOnboardingSubmission,
} from "../../../supabase/functions/autospy-studio/onboardingPolicy.ts";

export interface ProspectOnboardingProps {
  dealerName: string;
  sample: boolean;
  submit: (input: StudioOnboardingSubmission) => Promise<StudioOnboardingResult>;
  backHref: string;
}

type FormState = "editing" | "submitting" | "uncertain" | "error" | "unavailable" | "received";
const REQUEST_TIMEOUT_MS = 15_000;
const VALIDATION_ID = "00000000-0000-4000-8000-000000000000";
const inputClass = "min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-950 focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[#123F2A] disabled:bg-slate-100";
const definitiveRefusals: Record<string, { status: number; message: string }> = {
  command_conflict: { status: 409, message: "This setup request could not be accepted because its request reference conflicts with an earlier submission. Please contact your AutoSpy representative." },
  request_limit: { status: 429, message: "Setup requests for this demo have reached the current limit. Please contact your AutoSpy representative." },
  onboarding_unavailable: { status: 503, message: "Setup requests are not available for this demo yet. Please contact your AutoSpy representative or return to the demo." },
};

/** The changing private-link scope owns its form and command; nothing is persisted in browser storage. */
export function ProspectOnboarding(props: ProspectOnboardingProps) {
  return <ScopedProspectOnboarding key={JSON.stringify([props.dealerName, props.sample, props.backHref])} {...props} />;
}

function ScopedProspectOnboarding({ dealerName, sample, submit, backHref }: ProspectOnboardingProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<FormState>("editing");
  const [message, setMessage] = useState<string | null>(null);
  const mounted = useRef(false);
  const pending = useRef(false);
  const attempt = useRef<StudioOnboardingSubmission | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current) clearTimeout(timer.current);
      attempt.current = null;
    };
  }, []);

  const clearContact = () => {
    setName(""); setEmail(""); setRole(""); setConsent(false);
    attempt.current = null;
  };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending.current || state === "received" || state === "unavailable") return;

    let command = attempt.current;
    if (state !== "uncertain") {
      const parsed = validateStudioOnboardingSubmission({ commandId: command?.commandId ?? VALIDATION_ID, contact: { name, email, role }, consent });
      if (!parsed.ok) {
        setState("error");
        setMessage("Enter your name, a valid work email, and your role, then agree to be contacted about setup.");
        return;
      }
      if (!command || JSON.stringify(command.contact) !== JSON.stringify(parsed.value.contact)) {
        try {
          command = Object.freeze({ commandId: crypto.randomUUID(), contact: Object.freeze({ ...parsed.value.contact }), consent: true as const });
        } catch {
          setState("error");
          setMessage("A secure setup request could not be created. Please try again from a secure browser connection.");
          return;
        }
        attempt.current = command;
      }
    }
    if (!command) return;
    pending.current = true;
    setState("submitting");
    setMessage(null);
    let settled = false;
    const uncertain = () => {
      if (settled || !mounted.current) return;
      settled = true;
      pending.current = false;
      setState("uncertain");
      setMessage("We could not confirm whether your request was received. Your details are kept for an identical retry. Choose Retry this request to check again.");
    };
    const timeout = setTimeout(uncertain, REQUEST_TIMEOUT_MS);
    timer.current = timeout;
    try {
      const result = await submit(command);
      if (settled || !mounted.current) return;
      if (!isStudioOnboardingResult(result)) { uncertain(); return; }
      if (result.ok) {
        settled = true;
        pending.current = false;
        clearContact();
        setState("received");
        return;
      }
      const refusal = definitiveRefusals[result.error];
      if (refusal && result.status === refusal.status) {
        settled = true;
        pending.current = false;
        clearContact();
        setState("unavailable");
        setMessage(refusal.message);
        return;
      }
      if (result.status && [401, 403, 404, 410].includes(result.status)) {
        settled = true;
        pending.current = false;
        clearContact();
        setState("unavailable");
        setMessage("This demo is no longer available for dealership setup. Return to the demo or ask for a current invitation.");
        return;
      }
      if (result.status === 400 || result.status === 422) {
        settled = true;
        pending.current = false;
        setState("error");
        setMessage("The setup details were not accepted. Review the form and try again.");
        return;
      }
      uncertain();
    } catch {
      uncertain();
    } finally {
      clearTimeout(timeout);
      if (timer.current === timeout) timer.current = null;
    }
  };

  const locked = state === "submitting" || state === "uncertain";
  return (
    <main className="min-h-screen bg-[#FAF7F2] px-4 py-8 text-slate-950 sm:px-6 sm:py-12">
      <section aria-labelledby="setup-title" className="mx-auto w-full min-w-0 max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
        <p className="text-sm font-semibold text-[#123F2A]">AutoSpy · Dealership setup</p>
        <h1 id="setup-title" className="mt-2 text-3xl font-semibold leading-tight">Start dealership setup</h1>
        <p className="mt-3 break-words text-lg font-medium">{dealerName}</p>
        {sample && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950">This demo uses sample data. Dealership setup will connect your verified dealership and inventory.</p>}

        {state === "received" ? (
          <div role="status" className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
            <h2 className="text-lg font-semibold">Setup request received</h2>
            <p className="mt-2 font-semibold">Verification pending</p>
            <p className="mt-2 text-sm leading-6">Your request has been saved. Account and dealership verification are the next steps before AutoSpy can be activated.</p>
          </div>
        ) : state === "unavailable" ? (
          <p role="alert" className="mt-6 rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-950">{message}</p>
        ) : (
          <form className="mt-6 flex min-w-0 flex-col gap-5" onSubmit={send} noValidate aria-busy={state === "submitting"}>
            <p id="setup-explanation" className="text-sm leading-6 text-slate-700">Share your work contact details to begin. Activation follows account and dealership verification.</p>
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Your name
              <input name="name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} maxLength={100} required disabled={locked} className={inputClass} />
            </label>
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Work email
              <input name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={event => setEmail(event.target.value)} maxLength={254} required disabled={locked} className={inputClass} />
            </label>
            <label className="flex min-w-0 flex-col gap-2 text-sm font-semibold">Role at the dealership
              <input name="role" autoComplete="organization-title" value={role} onChange={event => setRole(event.target.value)} maxLength={100} required disabled={locked} className={inputClass} />
            </label>
            <label className="flex items-start gap-3 text-sm leading-6 text-slate-800">
              <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} required disabled={locked} className="mt-1 size-5 shrink-0 accent-[#123F2A]" />
              <span>Yes, you may contact me about setting up AutoSpy for this dealership.</span>
            </label>
            {message && <p id="setup-error" role="alert" className="rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-950">{message}</p>}
            <button type="submit" disabled={state === "submitting"} aria-describedby={message ? "setup-error" : "setup-explanation"} className="min-h-12 w-full whitespace-normal rounded-lg bg-[#123F2A] px-4 py-3 text-base font-semibold leading-6 text-white hover:bg-[#23533b] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-[#123F2A] disabled:opacity-70">
              {state === "submitting" ? "Submitting setup request…" : state === "uncertain" ? "Retry this request" : "Set up AutoSpy for this dealership"}
            </button>
          </form>
        )}

        <a href={backHref} className="mt-6 inline-flex min-h-11 items-center text-sm font-semibold text-[#123F2A] underline underline-offset-4">Return to demo</a>
      </section>
    </main>
  );
}

export default ProspectOnboarding;
