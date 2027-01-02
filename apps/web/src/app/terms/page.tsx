import type { Metadata } from "next";
import Link from "next/link";
import { LegalContact, legalOperator, LegalPage } from "../privacy/legal-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Terms of Service", description: "Rules for using the Community Bot dashboard and integrations." };

const contents = [
  { id: "service", label: "The service" },
  { id: "accounts", label: "Accounts and access" },
  { id: "responsible-use", label: "Responsible use" },
  { id: "content-and-privacy", label: "Your content and privacy" },
  { id: "availability", label: "Availability and service changes" },
  { id: "limits-and-updates", label: "Limits and updates" },
  { id: "contact", label: "Contact" },
] as const;

export default function TermsPage() {
  const operator = legalOperator();
  return <LegalPage title="Terms of Service" operator={operator} summary="Rules for using your account, the dashboard, and the community bot." contents={contents} summaryPoints={["Use your own accounts and the permissions assigned to you.","Respect community rules, connected-platform terms, and other people's content.","Bot actions depend on external services. Availability and reward delivery can vary."]}>
    <section id="service"><h2>The service</h2><p>These terms apply to this Community Bot service{operator && <> operated by {operator.name}</>}. Community Bot connects one creator&apos;s Discord and Twitch services and provides community accounts, a staff dashboard, commands, and optional Channel Points features.</p><p>The repository&apos;s software license governs use and distribution of the open-source code.</p></section>
    <section id="accounts"><h2>Accounts and access</h2><p>Use accounts you own or are authorized to manage. Sign in with a verified email through Google, Discord, or Twitch when your operator offers that option. Use the same sign-in method when you return. A Viewer can manage their own profile and linked community accounts. Bot controls require a staff role.</p><p>The owner manages connections and appoints Admins. Admins manage bot tools and Mod access on their assigned platforms. Mods can use the bot controls assigned to them. Staff access can change when platform roles or mappings change.</p><p>Keep your accounts and credentials secure. Keep login sessions private and respect other people&apos;s identities and permissions. You must meet the connected platforms&apos; age requirements. This service is intended for people aged 13 or older.</p></section>
    <section id="responsible-use"><h2>Responsible use</h2><p>Do not use the service for unlawful activity, harassment, spam, unauthorized access, or disruption of a platform or community. Follow community rules and the terms that apply to Google, Discord, and Twitch. Do not upload images you lack permission to use or include sensitive personal information in commands and reward submissions.</p><p>You remain responsible for actions you request, platform permissions you grant, and content you submit. The creator remains responsible for configuring the bot and honoring community rewards. This service does not issue cash, guarantee reward delivery, or replace Twitch&apos;s Channel Points rules.</p></section>
    <section id="content-and-privacy"><h2>Your content and privacy</h2><p>You retain your rights in uploaded pictures and other content you provide. You give the service permission to store, resize, and show your content as needed for the feature you use. Only your signed-in account can see your personal profile picture.</p><p>The <Link href="/privacy">Privacy Policy</Link> explains account linking, stored records, cookies, and deletion requests. Provider revocation and deletion of existing service records are separate actions.</p></section>
    <section id="availability"><h2>Availability and service changes</h2><p>The service depends on external platforms, network connections, and hosting. It may be interrupted, changed, paused, or discontinued. We do not promise continuous availability, error-free commands, or successful reward processing. Check the dashboard before relying on a bot action, and keep your own copies of important configuration.</p><p>We may restrict access to protect the service, respond to abuse, comply with law, or address platform requirements. Connected platforms may independently revoke permissions or restrict features.</p></section>
    <section id="limits-and-updates"><h2>Limits and updates</h2><p>The service is provided as available, with no additional warranty of uninterrupted or error-free operation. Nothing in these terms removes a right or remedy that applicable law does not allow us to exclude.</p><p>We may update these terms as the service changes, with the current version and date posted here. Material changes may also be communicated through the dashboard. Contact us if you have questions before continuing to use the service.</p></section>
    <section id="contact"><h2>Contact</h2><p>For questions about these terms, account access, or service concerns, contact <LegalContact email={operator?.email} />.</p></section>
  </LegalPage>;
}
