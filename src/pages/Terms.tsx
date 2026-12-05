import LegalPage, { Section, List, Sub, ILink, Mail, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const Terms = () => (
  <LegalPage
    title="Terms of Service"
    path="/terms"
    intro={
      <p>
        AutoCurb LLC operates AutoLabels (autolabels.io). AutoLabels provides window stickers, dealer
        addenda, FTC Buyers Guides, electronic signing and the customer Vehicle Passport (including
        MarketPASS) for dealerships and their customers. These Terms of Service govern your use of
        autolabels.io and the related services (the &quot;Services&quot;).
      </p>
    }
  >
    <Section n={1} title="Who we are and agreement">
      <p>
        AutoCurb LLC operates AutoLabels (autolabels.io) (&quot;AutoLabels,&quot; &quot;we,&quot; &quot;us&quot;). By opening
        a Vehicle Passport, signing a document, submitting a form, or using a dealer account, you agree to
        these Terms and to our <ILink to="/privacy">Privacy Policy</ILink>. If you use the Services for a
        dealership, you confirm you are authorized to act for it. If you do not agree, do not use the Services.
      </p>
    </Section>

    <Section n={2} title="Dealer relationship">
      <p>
        When you view a vehicle, request a price, ask about a trade, request a test drive, or sign a
        document through AutoLabels, the party you transact with is the participating dealership, not
        AutoLabels. The dealership is responsible for its vehicles, prices, fees, add-ons, offers,
        availability, documents, and for complying with the laws that apply to its sales. AutoLabels supplies
        software; it is not a dealer, broker, lender, or party to your purchase, and nothing on a Vehicle
        Passport is an offer from AutoCurb LLC.
      </p>
    </Section>

    <Section n={3} title="Eligibility">
      <p>You must be at least 18 years old and located in the United States to use the Services.</p>
    </Section>

    <Section n={4} title="Dealer accounts">
      <p>
        Dealership subscriptions are governed by the dealer subscription terms in your order or account,
        which apply together with these Terms. Billing questions, cancellations, refunds and billing
        disputes go to <Mail to={C.billing} />. You are responsible for activity under your accounts and
        for keeping credentials confidential.
      </p>
    </Section>

    <Section n={5} title="AutoLabels services and product provisions">
      <Sub title="MarketPASS and the Vehicle Passport">
        <p>
          The Vehicle Passport at <code>/v/</code> is a dealer-published page for one vehicle. MarketPASS is
          the market-intelligence layer on that page: it compares the vehicle&apos;s price with comparable
          listings and shows an estimated market value, a price position, and related scores. Those figures
          are estimates drawn from the data available when they were computed, they can differ from what other
          sources show, and they are not an appraisal, a guarantee of value, or a promise that a price is
          available to you. Scores summarize how much of the vehicle&apos;s information is present and checked;
          a lower score can mean less data is available, not that something is wrong.
        </p>
      </Sub>
      <Sub title="Vehicle data sources and freshness">
        <p>
          Vehicle information on the Services comes from the dealership&apos;s own inventory and documents and
          from third-party data providers, including vehicle-specification and market-data providers
          (MarketCheck), the National Highway Traffic Safety Administration (NHTSA) for VIN decoding, recalls
          and safety information, the U.S. EPA fueleconomy.gov for fuel economy, and window-sticker image
          providers. Each fact is current only as of the date it was retrieved; where a retrieval or check
          date is shown, it is the date that check ran, and vehicle availability, price, recalls and market
          conditions can change afterward. Where a check is missing, pending, or stale, the Services are
          designed to show it as pending or unavailable rather than as verified. Confirm current availability,
          price and details with the dealership before you rely on them.
        </p>
      </Sub>
      <Sub title="Dealer-attested claims">
        <p>
          Some items, such as ownership counts or title status, may be the dealership&apos;s own statement and
          are labeled as dealer-stated or dealer-attested where the Services know that. A dealer-attested
          item has not been independently verified by AutoLabels. Ask the dealership for the record behind
          any claim that matters to your decision. A link to a vehicle history report supplied by the dealer is
          a link to that report; AutoLabels does not restate its contents.
        </p>
      </Sub>
      <Sub title="Equipment, history and recall limitations">
        <p>
          Equipment and option lists are decoded from the VIN and dealer information and may omit, misstate,
          or generalize items; dealer-installed accessories are described by the dealership. Vehicle history
          information depends on what reached the reporting source and may be incomplete. Recall information
          reflects the NHTSA data available when checked and may not include recalls announced later or
          campaigns not tied to the VIN. None of this replaces a physical inspection, a title search, or
          confirmation with the dealership. A check that shows no open recall on the date it ran does not mean
          the vehicle will never have one.
        </p>
      </Sub>
      <Sub title="Warranty verification">
        <p>
          Where the Services show factory warranty terms, they are derived from the vehicle&apos;s make, model
          year, and in-service date information. Remaining coverage depends on the in-service date, mileage,
          the manufacturer&apos;s terms, and any exclusions, so the Services describe remaining coverage as
          requiring confirmation unless the in-service date is on record. Dealer and extended coverage is the
          dealership&apos;s or the plan provider&apos;s responsibility. Confirm warranty terms in writing with the
          dealership or manufacturer.
        </p>
      </Sub>
      <Sub title="OEM reference documents">
        <p>
          Manufacturer window stickers, build sheets, brochures and owner materials, where shown, are
          reference copies obtained from third-party providers or manufacturer sites and may not match the
          vehicle exactly, may be unavailable, and are owned by their respective manufacturers. They are
          provided for convenience and do not replace the label that was affixed to the vehicle.
        </p>
      </Sub>
      <Sub title="Dealer addenda and stickers">
        <p>
          A dealer addendum or used-car window sticker is the dealership&apos;s document. The dealership sets
          every product, price, fee and description on it. AutoLabels formats, stores and delivers those
          documents and records signatures; it does not set the dealership&apos;s prices or decide whether a
          product is optional or required for you. Read each document before you sign.
        </p>
      </Sub>
      <Sub title="FTC Buyers Guides and compliance tools">
        <p>
          The Services can fill the FTC Buyers Guide required for used vehicles under the FTC Used Car Rule
          (16 CFR Part 455), and state-specific forms where a state requires its own, from information the
          dealership provides. The Monroney label requirement for new vehicles is a federal requirement
          for manufacturers and dealers. The FTC&apos;s 2024 CARS Rule was vacated by the U.S. Court of Appeals
          for the Fifth Circuit in January 2025, and AutoLabels does not claim compliance with it. AutoLabels
          is a software tool; it is not a law firm, does not give legal advice, and does not guarantee that
          any document meets any law. The dealership is responsible for the accuracy and completeness of its
          disclosures.
        </p>
      </Sub>
      <Sub title="AI-assisted dealer tools">
        <p>
          Dealers can use AI-assisted tools to draft vehicle descriptions from vehicle and dealership
          information. Dealers are responsible for reviewing what they publish. Consumer contact details
          are not part of those prompts.
        </p>
      </Sub>
    </Section>

    <Section n={6} title="Your submissions and accuracy">
      <p>
        Information you submit through a form (such as your name, phone, email, trade-in details, or a
        message) must be accurate and yours to provide. Dealer users represent that prices, products, fees
        and vehicle information they enter are accurate, complete, and lawful to present. Submitting a form
        sends your information to the dealership, which may contact you about the vehicle; a submission is a
        request, not a confirmed hold, appointment, or sale.
      </p>
    </Section>

    <Section n={7} title="Electronic communications and E-SIGN consent">
      <p>
        You agree we and the dealership may communicate with you electronically, including through the
        Services, email, and (where you have given consent) text messages. Before you sign a document, you
        are shown an electronic records and signatures disclosure and asked to consent. Under the federal
        E-SIGN Act and state UETA laws, your electronic signature on that document is treated as equivalent
        to a handwritten signature. You may ask the dealership for a paper copy of any signed document, and
        you may withdraw consent to electronic dealing before you sign by contacting the dealership;
        withdrawal does not affect documents you already signed. The signing record includes your signature,
        initials, selections, a SHA-256 hash of the document you saw, the time, your browser details, and the
        IP address seen at signing.
      </p>
    </Section>

    <Section n={8} title="Text messages">
      <p>
        Where the dealership sends you a text through AutoLabels, such as a link to review and sign a document
        or a verification code, the messages are described in our <ILink to="/sms-terms">SMS Terms</ILink>.
        Consent to texts is not a condition of buying anything. Reply STOP to opt out.
      </p>
    </Section>

    <Section n={9} title="Acceptable use and misuse reports">
      <p>
        Do not misuse the Services: no unauthorized access, interference, scraping, reverse engineering,
        automated harvesting of listings or contact data, false or infringing submissions, or use of the
        Services to deceive consumers. Report misuse or abuse to <Mail to={C.support} />.
      </p>
    </Section>

    <Section n={10} title="Intellectual property">
      <p>
        The Services, software and AutoLabels marks belong to AutoCurb LLC and its licensors. Dealers keep
        ownership of their content and grant us a limited license to host, process and display it to provide
        the Services. Manufacturer names, logos and documents belong to their owners.
      </p>
    </Section>

    <Section n={11} title="Third-party data and services">
      <p>
        The Services rely on third-party providers for data, messaging, email, hosting and AI features. We do
        not control those providers and are not responsible for the accuracy or availability of their data. The
        Privacy Policy lists the providers that handle personal information. Links to dealer or third-party
        sites are governed by those sites&apos; terms.
      </p>
    </Section>

    <Section n={12} title="Disclaimers">
      <p>
        THE SERVICES, INCLUDING ALL VEHICLE DATA, SCORES, MARKET FIGURES AND DOCUMENTS, ARE PROVIDED &quot;AS IS&quot;
        AND &quot;AS AVAILABLE.&quot; TO THE EXTENT PERMITTED BY LAW, AUTOCURB LLC DISCLAIMS ALL WARRANTIES, EXPRESS
        OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY, AND
        NON-INFRINGEMENT, AND DOES NOT WARRANT UNINTERRUPTED OR ERROR-FREE OPERATION OR THAT ANY DOCUMENT
        SATISFIES ANY LAW. Some states do not allow certain disclaimers, so some of these may not apply to you.
      </p>
    </Section>

    <Section n={13} title="Limitation of liability">
      <p>
        TO THE EXTENT PERMITTED BY LAW, AUTOCURB LLC IS NOT LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL,
        CONSEQUENTIAL OR PUNITIVE DAMAGES, OR LOST PROFITS, ARISING FROM THE SERVICES. FOR DEALER ACCOUNTS,
        TOTAL LIABILITY FOR A CLAIM IS LIMITED TO THE AMOUNTS THE DEALERSHIP PAID FOR THE SERVICES IN THE TWELVE
        MONTHS BEFORE THE CLAIM. For consumers who use the Services without a paid account, total liability is
        limited to the extent the law allows. Nothing here limits liability that cannot be limited by law, and
        nothing limits your rights against the dealership.
      </p>
    </Section>

    <Section n={14} title="Governing law and disputes">
      <p>
        These Terms are governed by Connecticut law, without regard to conflict-of-law rules, except where
        your state&apos;s mandatory consumer protections apply. Formal notices and legal process go to{" "}
        <Mail to={C.legal} />. Before filing a claim, please contact us so we can try to resolve it.
      </p>
    </Section>

    <Section n={15} title="Changes">
      <p>
        We may update these Terms. The date at the top shows the latest version. Material changes apply
        going forward; continued use after an update means you accept it.
      </p>
    </Section>

    <Section n={16} title="Contact">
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

export default Terms;
