import LegalPage, { Section, List, Sub, ILink, Mail, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const Privacy = () => (
  <LegalPage
    title="Privacy Policy"
    path="/privacy"
    updated="December 22, 2026"
    intro={
      <p>
        AutoCurb LLC operates AutoLabels (autolabels.io). This policy explains what personal information we
        handle when you view a Vehicle Passport, submit a form, receive a text, sign a document, or use a
        dealer account, and who is responsible for it.
      </p>
    }
  >
    <Section id="roles" n={1} title="Who we are and roles">
      <p>AutoCurb LLC operates AutoLabels (autolabels.io). Our role depends on whose information it is.</p>
      <List
        items={[
          <><strong>Dealership customers (consumers).</strong> For information about shoppers and buyers that
            reaches AutoLabels through a dealership, such as form submissions, signed documents and
            vehicle-interest activity, the participating dealership is the business or controller and AutoCurb
            LLC is its service provider or processor, acting on the dealer&apos;s instructions. The dealership&apos;s
            own privacy notice also applies, and consumer requests about that data can be sent to the dealership
            or to us at <Mail to={C.privacy} />, and we will route them.</>,
          <><strong>Dealer staff, our own marketing visitors, and sales inquiries.</strong> For dealer staff
            accounts, visitors to the AutoLabels marketing pages, and demonstration or sales inquiries,
            AutoCurb LLC is the business or controller.</>,
        ]}
      />
    </Section>

    <Section n={2} title="Information we collect">
      <Sub title="From you">
        <List
          items={[
            "Contact details and messages you enter in a form: name, email, phone, a preferred way to be contacted, an optional message, and ZIP code where you provide or we are given one.",
            "Trade-in details you enter for Value My Trade, such as VIN, mileage and condition, and test-drive or reservation requests.",
            "Signing information: your signature, initials, selections, and your consent to sign electronically.",
            "For dealer staff: account details such as name, work email, role and dealership.",
            "For demo requests on our marketing pages: name, work email, dealership, optional phone and workflow interest.",
          ]}
        />
      </Sub>
      <Sub id="booking-privacy" title="Demo scheduling">
        <p>
          Request a Demo on our marketing pages opens a scheduling page run by Cal.com inside the page. Opening
          it loads Cal.com in your browser, which receives your IP address and browser details. What you enter
          there (name, email, time zone and booking answers) goes to Cal.com and to us as the booking owner,
          under Cal.com&apos;s own terms and privacy policy.
        </p>
      </Sub>
      <Sub title="From the dealership">
        <p>
          The dealership supplies vehicle, inventory, pricing, fee, add-on and document information, customer
          records it holds (for example a name and phone number for a signing link), and the dealer settings
          that control what a Vehicle Passport shows.
        </p>
      </Sub>
      <Sub title="From vehicle-data providers">
        <p>
          We receive vehicle information tied to a VIN (specifications and equipment, market comparison data,
          recalls, safety and fuel-economy data, window-sticker images, and trade valuations). This is
          information about vehicles, not people, but it may be linked to a person when a dealership records
          the vehicle against a customer or deal.
        </p>
      </Sub>
      <Sub title="Automatically">
        <List
          items={[
            "On Vehicle Passport and listing pages: events such as page opens, section views, scroll depth, time on page, photo and document views, clicks on actions such as call, text, reserve and share, and form opens and submissions, tied to a random visitor ID and session ID, with the page address and referring site. Private link tokens and search or query details are removed from the page address and referring site before they are stored.",
            "With those events our server records the IP address, browser, device and operating system, and an approximate location (country, region, city) derived from network headers.",
            "If your browser sends a Global Privacy Control signal, these events are not sent and no returning-visitor ID is stored.",
            "At signing: the IP address (which our page looks up through a third-party service), browser user agent, language, and time.",
            "Standard server logs and the technical information in your browser request.",
          ]}
        />
        <p>
          See the <ILink to="/cookies">Cookie &amp; Tracking Notice</ILink> for the browser storage involved.
        </p>
      </Sub>
    </Section>

    <Section n={3} title="How we use it">
      <List
        items={[
          "To show you the Vehicle Passport, deliver requested documents, route your inquiry to the dealership, and let you sign documents.",
          "To send texts and emails you or the dealership initiate, such as a signing link, a verification code, or an alert to the dealership about your inquiry.",
          "To give dealerships engagement information about how shoppers use their Vehicle Passports and QR codes.",
          "To keep a tamper-evident signing record and meet legal retention needs.",
          "To operate, secure, debug and improve the Services, prevent fraud and abuse, and comply with law.",
          "For dealer staff and marketing visitors: to provide accounts and billing support, respond to inquiries and request demos.",
        ]}
      />
    </Section>

    <Section n={4} title="AI-assisted features">
      <p>
        Dealers can use an AI description writer. It sends vehicle details (such as year, make, model, trim,
        equipment, price and dealership instructions) to an AI provider (Anthropic and, where the dealer
        selects it, OpenAI, or an AI gateway operated by Lovable) to draft a vehicle description that the
        dealer reviews. The consumer contact details in forms, signing records and texts are not part of
        those requests. We have not verified each AI provider&apos;s data-use terms for this deployment, so we do
        not state here whether those providers may use submitted vehicle text for training.
      </p>
    </Section>

    <Section n={5} title="How we share it">
      <List
        items={[
          <><strong>The dealership</strong> you interact with receives your form submissions, signing records and engagement activity about its vehicles.</>,
          <><strong>Service providers (sub-processors)</strong> that process data for us: Supabase (database, authentication, file storage and server functions); Lovable (application hosting); Signal House (text-message delivery, receiving your phone number and the message text); Resend, or SendGrid where configured (email delivery, receiving the recipient address and message); and, for vehicle-data and dealer features, MarketCheck, Black Book, VinAudit and MonroneyLabels, which receive VINs and vehicle details, not your contact information; the AI providers named above; Firecrawl, which renders dealer web pages; Google Places (a dealership&apos;s public review rating); and Stripe for dealer billing. The U.S. government sources NHTSA and EPA are queried by VIN or vehicle. We have not verified each provider&apos;s contract terms or data-use terms and do not state them here.</>,
          <><strong>Other services your browser contacts:</strong> Google Fonts (your IP address and browser request), ipify (your IP address during signing) and Cal.com (your IP address and browser request when you open demo scheduling).</>,
          <><strong>Legal and safety:</strong> where required by law or legal process, or to protect rights, safety and the Services.</>,
          <><strong>Business transfers:</strong> if AutoCurb LLC is involved in a merger, financing, or sale of assets, information may transfer under this policy.</>,
        ]}
      />
    </Section>

    <Section n={6} title="No sale; no targeted advertising">
      <p>
        AutoLabels does not sell personal information for money and does not share it for cross-context
        behavioral advertising. We do not load advertising pixels or advertising networks on our pages, and
        we do not give mobile numbers or text opt-in consent to third parties for their marketing. Dealerships
        are separate businesses and may use their own tools; their practices are described in their own notices.
      </p>
    </Section>

    <Section n={7} title="Cookies and similar technologies">
      <p>
        Details of what is stored in your browser and why are in the <ILink to="/cookies">Cookie &amp; Tracking Notice</ILink>.
      </p>
    </Section>

    <Section n={8} title="Retention">
      <p>
        We keep information while the dealer account is active and as the law requires. We do not state a fixed
        retention period for each category. Signed-document archives record a retention date, but no
        automatic deletion runs today, so deletion happens on request (see Your Privacy Choices) rather
        than on a schedule.
      </p>
    </Section>

    <Section n={9} title="Security and data-exposure reports">
      <p>
        We use access controls, tenant separation, and encrypted connections designed to protect information.
        No system is perfectly secure. Report a suspected data exposure to <Mail to={C.privacy} />.
      </p>
    </Section>

    <Section id="rights" n={10} title="Your rights">
      <p>
        Depending on where you live, including under California (CCPA/CPRA) and Connecticut (CTDPA) law, you
        may have the right to know and access personal information, correct it, delete it, receive a portable
        copy, opt out of sale, sharing and targeted advertising, limit use of sensitive personal information,
        and not be discriminated against for exercising rights. Because the dealership is usually the
        controller of consumer data, we will help route or fulfil requests on its behalf.
      </p>
      <p>
        Global Privacy Control: when your browser sends a Global Privacy Control signal, our Vehicle Passport pages
        do not send engagement events and do not store a returning-visitor ID. Delivering the page, handling
        a form you submit, and keeping a signing record continue. Other requests can be made by email.
      </p>
    </Section>

    <Section n={11} title="How to exercise rights">
      <p>
        Use <ILink to="/privacy-choices">Your Privacy Choices</ILink> or email <Mail to={C.privacy} />. We
        verify identity by matching the details you give to our records and may ask for more. An authorized
        agent may submit a request with your written permission. If we deny a request, you may appeal by
        emailing <Mail to={C.privacy} /> with the subject &quot;Appeal.&quot; For text opt-outs, see the <ILink to="/sms-terms">SMS Terms</ILink>.
      </p>
    </Section>

    <Section n={12} title="Children">
      <p>The Services are not directed to people under 18, and we do not knowingly collect their information.</p>
    </Section>

    <Section n={13} title="Changes">
      <p>We may update this policy. The date at the top shows the latest version; material changes will be noted on this page.</p>
    </Section>

    <Section n={14} title="Contact">
      <List
        items={[
          <><Mail to={C.privacy} />: privacy rights requests, appeals, tracking and cookie questions, data-exposure concerns.</>,
          <><Mail to={C.support} />: help, text-message HELP, opt-out assistance, misuse and abuse reports.</>,
          <><Mail to={C.legal} />: contractual notices, formal disputes, legal process.</>,
          <><Mail to={C.billing} />: dealer subscriptions, cancellations, refunds, billing disputes.</>,
          <><Mail to={C.sales} />: sales and demonstrations only.</>,
        ]}
      />
    </Section>
  </LegalPage>
);

export default Privacy;
