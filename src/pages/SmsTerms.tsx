import LegalPage, { Section, List, ILink, Mail, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const SmsTerms = () => (
  <LegalPage
    title="SMS Terms"
    path="/sms-terms"
    intro={
      <p>
        These terms apply to text messages sent through AutoLabels (autolabels.io), a service operated by
        AutoCurb LLC, on behalf of dealerships.
      </p>
    }
  >
    <Section n={1} title="Program name and who sends">
      <p>
        Program name: AutoLabels Dealer Messages. Messages are sent by the participating dealership you
        are dealing with, through the AutoLabels platform. AutoCurb LLC operates the platform and its
        text-message delivery provider (Signal House) delivers the messages.
      </p>
    </Section>

    <Section n={2} title="Message types">
      <List
        items={[
          "A link to review and electronically sign a dealer addendum or related document, sent when the dealership starts a signing request for you.",
          "A one-time verification code, sent when you ask to receive a vehicle information packet and the dealership requires phone verification.",
          "Follow-up about a vehicle inquiry, where you chose Text as your preferred contact method on a Vehicle Passport form and agreed to receive texts. The dealership sends these and may use AutoLabels or its own messaging tools.",
        ]}
      />
    </Section>

    <Section n={3} title="Consent">
      <p>
        By giving your mobile number to the dealership for a signing link or document request, or by
        entering it to receive a verification code, you agree to receive these messages at that number.
        On a Vehicle Passport form, choosing Text and submitting shows the consent wording for the
        AutoLabels Dealer Messages program next to the button. Where dealership staff enter a number for you,
        staff confirm in the app that you agreed. Consent is not a condition of purchasing any vehicle,
        product or service.
      </p>
    </Section>

    <Section n={4} title="Frequency, rates and carriers">
      <p>
        Message frequency varies with your activity. Message and data rates may apply. Carriers are not liable
        for delayed or undelivered messages.
      </p>
    </Section>

    <Section n={5} title="Opt out and help">
      <p>
        Reply STOP to stop messages from this program; you should receive one confirmation message and no
        more messages after that. Reply HELP for help, or email <Mail to={C.support} /> for help or assistance
        with opting out.
      </p>
    </Section>

    <Section n={6} title="Your information">
      <p>
        Mobile numbers and text-message opt-in consent are not shared with third parties for their
        marketing. See the <ILink to="/privacy">Privacy Policy</ILink> and <ILink to="/terms">Terms of Service</ILink>.
        Privacy requests go to <Mail to={C.privacy} />.
      </p>
    </Section>
  </LegalPage>
);

export default SmsTerms;
