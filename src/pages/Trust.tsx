import { useNavigate } from "react-router-dom";
import Logo from "@/components/brand/Logo";
import Seo from "@/components/Seo";
import { ArrowRight, ShieldCheck, Lock, FileText, Database, Mail, KeyRound, ScrollText } from "lucide-react";
import { LegalFooterLinks, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const Section = ({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof ShieldCheck;
  title: string;
  children: React.ReactNode;
}) => (
  <section className="rounded-2xl border border-border bg-card p-6 lg:p-8 shadow-sm">
    <div className="flex items-center gap-3 mb-4">
      <div className="w-9 h-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
        <Icon className="w-4 h-4" />
      </div>
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
    </div>
    <div className="space-y-3 text-sm text-muted-foreground leading-relaxed">{children}</div>
  </section>
);

const Trust = () => {
  const navigate = useNavigate();

  return (
    <div className="bg-background min-h-screen">
      <Seo
        title="Trust & Security — AutoLabels.io"
        description="How AutoLabels.io handles dealer and customer data: access controls, tenant isolation, signing records, retention, service providers, and how to contact us about privacy or a suspected data exposure."
        path="/trust"
      />

      <nav className="sticky top-0 z-40 bg-background/80 backdrop-blur-md border-b border-border">
        <div className="max-w-6xl mx-auto px-6 lg:px-8 h-16 flex items-center justify-between">
          <button onClick={() => navigate("/")} aria-label="Home">
            <Logo variant="full" size={28} />
          </button>
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate("/about")}
              className="hidden md:inline-flex text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              About
            </button>
            <button
              onClick={() => navigate("/login")}
              className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              Sign in
            </button>
            <button
              onClick={() => navigate("/onboarding")}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:opacity-90"
            >
              Get Started
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </nav>

      <header className="max-w-6xl mx-auto px-6 lg:px-8 pt-16 pb-10">
        <h1 className="text-3xl lg:text-5xl font-display font-semibold tracking-tight text-foreground">
          Trust & Security
        </h1>
        <p className="mt-4 text-base text-muted-foreground max-w-3xl">
          AutoLabels.io, operated by AutoCurb LLC, is a multi-tenant service that helps franchise and
          independent dealers produce window stickers, addendums, Buyers Guides, and customer-signed
          delivery packets. This page summarizes how the product is built. The binding terms are in
          the Terms of Service and Privacy Policy linked below.
        </p>
        <p className="mt-3 text-xs text-muted-foreground max-w-3xl">
          This page describes how the product works in code today. It is not an independent certification
          or third-party audit, and it is not a contract or a guarantee.
        </p>
      </header>

      <main className="max-w-6xl mx-auto px-6 lg:px-8 pb-20 grid gap-6 md:grid-cols-2">
        <Section icon={ShieldCheck} title="Access & authentication">
          <p>
            Dealer users sign in with email + password or Google. Each user belongs to one or more
            tenants (dealer groups) through an accepted membership record; unaccepted invitations
            do not grant access.
          </p>
          <p>
            Platform-admin actions are gated behind a dedicated <code>admin</code> role stored in a
            separate role table, never on the user profile, to prevent client-side privilege
            escalation.
          </p>
        </Section>

        <Section icon={Database} title="Tenant isolation">
          <p>
            Every tenant-owned table enforces row-level security in the database. Policies scope
            reads and writes to rows whose <code>tenant_id</code> matches the caller's accepted
            tenant memberships. The same rules apply to API access, edge functions, and the
            dealer UI.
          </p>
          <p>
            Customer-facing pages (public listings, signing links, installer proof) are reached through
            scoped links, and signing and sign-off links carry an expiry date in the database. A private
            link is a credential: anyone holding it can open that page until it expires or is revoked.
          </p>
        </Section>

        <Section icon={Lock} title="Hosting & platform">
          <p>
            The app uses a managed Postgres database, object storage, and serverless functions
            (Supabase), with application hosting by Lovable. We do not make a statement here about
            encryption at rest, which depends on those providers.
          </p>
          <p>
            Secrets (API keys for SMS, email, scraping, billing) are stored as server-side
            environment variables and are never shipped to the browser.
          </p>
        </Section>

        <Section icon={ScrollText} title="Signing evidence & audit trail">
          <p>
            Customer-signed addendums and deal packets capture an E-SIGN consent record, a SHA-256
            content hash, signer IP, user agent, and timestamp. A database rule blocks ordinary edits to
            an addendum once it is signed; platform administrators are exempt from that rule.
          </p>
          <p>
            Audit log entries are chained by hash when they are written. A hash supports comparing a
            record with a retained original; by itself it does not prove a record was never changed.
          </p>
        </Section>

        <Section icon={FileText} title="Data we collect">
          <p>
            <strong className="text-foreground">Dealer data:</strong> staff names and emails,
            inventory (VIN, year/make/model, photos, prices), product catalogs, signed documents,
            and operational events.
          </p>
          <p>
            <strong className="text-foreground">Customer data (entered by the dealer or the
            customer during signing):</strong> name, contact info, signature image, signing IP and
            user agent, and any acknowledgments the dealer requires for the transaction.
          </p>
          <p>
            We do not sell customer or dealer data. For dealership customers, the dealership is the
            business or controller and AutoCurb LLC acts as its service provider. See the Privacy Policy.
          </p>
        </Section>

        <Section icon={KeyRound} title="Subprocessors & integrations">
          <p>
            Providers used by the code today: Supabase (database, authentication, storage, functions),
            Lovable (application hosting), Signal House (text messages), Resend or SendGrid where configured
            (email), Stripe (dealer billing), Firecrawl (rendering dealer web pages), MarketCheck, Black Book,
            VinAudit and MonroneyLabels (vehicle data), and AI providers for the description writer
            (Anthropic, OpenAI, or an AI gateway operated by Lovable). We have not verified each provider's
            contract terms or data-use terms, and we do not state them here.
          </p>
          <p>
            Optional integrations (inventory feeds, Autocurb inventory sync, NHTSA recall lookup) send
            the fields that integration uses.
          </p>
        </Section>

        <Section icon={Database} title="Retention & deletion">
          <p>
            Information is kept while the dealer account is active and as the law requires. The code
            has no scheduled deletion job today: signed-document archives record a retention date but
            nothing deletes them automatically.
          </p>
          <p>
            A dealer admin can ask about export or deletion of their dealership's data at the address
            below. Consumer privacy requests go to the privacy address below or to the dealership.
          </p>
        </Section>

        <Section icon={Mail} title="Reporting a security issue">
          <p>
            If you believe you have found a suspected data exposure or a privacy issue, please email{" "}
            <a className="text-primary underline" href={`mailto:${C.privacy}`}>
              {C.privacy}
            </a>{" "}
            with enough detail to find it. Do not access data that is not yours.
          </p>
          <p>
            Help requests go to{" "}
            <a className="text-primary underline" href={`mailto:${C.support}`}>
              {C.support}
            </a>
            . Sales and demonstrations only: {C.sales}.
          </p>
        </Section>

        <Section icon={ShieldCheck} title="Compliance posture">
          <p>
            AutoLabels.io is designed around U.S. motor-vehicle retailing rules, including the federal
            Monroney Label Act, the FTC Used Car Rule (16 CFR Part 455), NHTSA recall disclosure, and
            state-specific addendum requirements such as California SB 766 and Connecticut K-208.
          </p>
          <p>
            We provide tooling to help dealers meet these rules; the dealer remains responsible
            for the accuracy of the disclosures they sign and deliver. We do not currently claim
            SOC 2, ISO 27001, HIPAA, or PCI certification.
          </p>
        </Section>
      </main>

      <footer className="border-t border-border">
        <div className="max-w-6xl mx-auto px-6 lg:px-8 py-8 text-xs text-muted-foreground flex flex-col gap-3">
          <LegalFooterLinks className="flex flex-wrap gap-x-4 gap-y-2" linkClassName="hover:text-foreground" />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>© {new Date().getFullYear()} AutoCurb LLC. AutoLabels.io is operated by AutoCurb LLC.</span>
            <div className="flex items-center gap-4">
              <button onClick={() => navigate("/about")} className="hover:text-foreground">About</button>
              <button onClick={() => navigate("/brand")} className="hover:text-foreground">Brand</button>
              <a href={`mailto:${C.privacy}`} className="hover:text-foreground">Privacy contact</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Trust;
