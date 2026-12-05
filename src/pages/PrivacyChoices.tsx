import LegalPage, { Section, List, ILink, Mail, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const PrivacyChoices = () => (
  <LegalPage
    title="Your Privacy Choices"
    path="/privacy-choices"
    intro={
      <p>
        AutoCurb LLC operates AutoLabels (autolabels.io). Here is how to use the privacy rights described in
        our <ILink to="/privacy">Privacy Policy</ILink>. For information shoppers give a dealership, the dealership
        is the controller and we act for it; we will route or fulfil your request either way.
      </p>
    }
  >
    <Section n={1} title="Your rights">
      <List
        items={[
          "Know and access the personal information we hold about you.",
          "Correct inaccurate information.",
          "Delete your information, subject to legal retention (for example, signed documents).",
          "Receive a portable copy.",
          "Opt out of sale, sharing and targeted advertising.",
          "Limit use of sensitive personal information.",
          "Not be treated differently for exercising these rights.",
        ]}
      />
    </Section>

    <Section n={2} title="How to submit a request">
      <p>
        Email <Mail to={C.privacy} /> with the right you want to use, the dealership and vehicle involved (if
        any), and the email or phone number you used. There is no separate in-app request form at this time.
      </p>
    </Section>

    <Section n={3} title="Verification and authorized agents">
      <p>
        We match the details you give to our records and may ask for more to confirm it is you. An authorized
        agent can submit a request for you with your written permission, and we may verify with you directly.
      </p>
    </Section>

    <Section n={4} title="Timing and appeals">
      <p>
        We respond within 45 days and may extend once by another 45 days when reasonably necessary, and we will
        tell you why. If we decline, you can appeal by emailing <Mail to={C.privacy} /> with the subject
        &quot;Appeal&quot;; we respond to appeals within the time state law requires.
      </p>
    </Section>

    <Section n={5} title="Opt out of sale, sharing and targeted advertising">
      <p>
        AutoLabels does not sell personal information, does not share it for cross-context behavioral
        advertising, and runs no advertising pixels, so there is no sale or sharing to switch off. If you
        want us to stop recording or to delete the first-party activity tied to your browser, say so in your
        request and include the visitor ID shown in your browser storage if you can (see the{" "}
        <ILink to="/cookies">Cookie &amp; Tracking Notice</ILink>). If your browser sends a Global
        Privacy Control signal, our Vehicle Passport pages turn off engagement measurement and do not store a
        returning-visitor ID.
      </p>
    </Section>

    <Section n={6} title="Limit use of sensitive personal information">
      <p>
        We do not collect sensitive personal information for purposes beyond providing the Services. You can
        still ask us to confirm this or to limit any use you are concerned about.
      </p>
    </Section>

    <Section n={7} title="Text messages">
      <p>Reply STOP to any text to opt out. See the <ILink to="/sms-terms">SMS Terms</ILink>, or email <Mail to={C.support} /> for help.</p>
    </Section>

    <Section n={8} title="Contact">
      <p>Rights requests, appeals and tracking questions: <Mail to={C.privacy} />.</p>
    </Section>
  </LegalPage>
);

export default PrivacyChoices;
