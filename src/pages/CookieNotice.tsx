import LegalPage, { Section, List, ILink, Mail, LEGAL_CONTACTS as C } from "@/components/legal/LegalPage";

const CookieNotice = () => (
  <LegalPage
    title="Cookie & Tracking Notice"
    path="/cookies"
    updated="December 22, 2026"
    intro={
      <p>
        AutoCurb LLC operates AutoLabels (autolabels.io). This notice lists the browser storage and tracking
        our pages use. It is limited to what our code sets; a dealership that links to its own tools is
        responsible for those.
      </p>
    }
  >
    <Section n={1} title="Strictly necessary">
      <List
        items={[
          <><strong>Sign-in session</strong> (set by Supabase, in local storage, dealer staff accounts only): keeps a signed-in user signed in.</>,
          <><strong>Sidebar state cookie</strong> (set by AutoLabels, dealer app only): remembers whether the navigation sidebar is open. It does not identify you.</>,
          <><strong>Staff name memory</strong> (local storage, dealer staff only): remembers the name a staff member last used to sign a prep or service form.</>,
        ]}
      />
    </Section>

    <Section n={2} title="Functional">
      <List
        items={[
          <><code>public_lang</code> (local storage): your chosen language on public pages.</>,
          <><code>al_pay_prefs2:</code> payment preferences (session storage): your payment-estimate choices for one vehicle, cleared when the tab closes.</>,
          <><code>al_zip</code> and <code>al_visit_src</code> (session storage): a ZIP code and whether you arrived by QR code, used to fill forms and label an inquiry, cleared when the tab closes.</>,
          <><code>al_verification_dock_dismissed</code> (session storage): remembers that you closed the verification report prompt.</>,
        ]}
      />
    </Section>

    <Section n={3} title="Analytics">
      <p>
        AutoLabels runs its own first-party measurement on Vehicle Passport and listing pages. It is not a
        third-party analytics or advertising service.
      </p>
      <List
        items={[
          <><code>autolabels_engagement_visitor_id</code> (local storage): a random ID that recognizes a returning browser.</>,
          <><code>al_passport_sid</code> (session storage): a random ID for one visit.</>,
          <><code>al_passport_experiment_v1</code> (local storage): which variant of a page test your browser was shown. The code that assigns it is not called by any page today, so it is not normally set.</>,
        ]}
      />
      <p>
        With these IDs we record events such as page and section views, scroll depth, time on page, clicks
        and form submissions, and our server adds your IP address, browser, device and approximate location.
        The page address and referring site are stored with private link tokens and query details removed.
        The dealership sees this activity for its own vehicles. One experimental page layout (/v-next) also
        writes events to a browser <code>dataLayer</code> array; AutoLabels does not load a tag manager or
        third-party analytics script.
      </p>
    </Section>

    <Section n={4} title="Advertising">
      <p>AutoLabels sets no advertising cookies and loads no advertising pixels on its pages.</p>
    </Section>

    <Section n={5} title="Other requests your browser makes">
      <p>
        Our pages load fonts from Google Fonts, which receives your IP address and browser details. At signing,
        our page asks a third-party service (ipify) for your IP address to include in the signing record.
        Opening Request a Demo on our marketing pages loads Cal.com&apos;s booking page in a frame; Cal.com may
        set its own cookies or storage under its own domain.
      </p>
    </Section>

    <Section n={6} title="Controlling storage and Global Privacy Control">
      <p>
        You can clear or block cookies and site storage in your browser settings; the tracker then issues a
        new random ID the next time you visit, and some features may not remember your choices. When your browser
        sends a Global Privacy Control signal, the Vehicle Passport measurement above is turned off and no
        returning-visitor ID is stored; scanning a QR code still records a scan count (without your browser
        details), because the scan resolves the vehicle page. We do not read the Do Not Track signal, and our
        measurement otherwise runs without an on-page consent banner. To ask us to stop or delete activity tied to your browser, see{" "}
        <ILink to="/privacy-choices">Your Privacy Choices</ILink>.
      </p>
    </Section>

    <Section n={7} title="Questions">
      <p>Contact <Mail to={C.privacy} />. See also the <ILink to="/privacy">Privacy Policy</ILink>.</p>
    </Section>
  </LegalPage>
);

export default CookieNotice;
