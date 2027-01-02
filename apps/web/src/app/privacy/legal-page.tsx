import type { ReactNode } from "react";
import { z } from "zod";
import PublicHeader from "@/components/public-header";

type Contents = readonly { id: string; label: string }[];

export function legalOperator() {
  const name = process.env.LEGAL_OPERATOR_NAME?.trim();
  const email = z.email().safeParse(process.env.LEGAL_CONTACT_EMAIL?.trim());
  return name && email.success ? { name, email: email.data } : undefined;
}

export function LegalContact({ email }: { email?: string }) {
  return email ? <a href={`mailto:${email}`}>{email}</a> : <>the operator of this Community Bot instance</>;
}

function ContentsLinks({ contents }: { contents: Contents }) {
  return <nav aria-label="On this page"><ol className="legal-contents-list">{contents.map(({ id, label }, index) =>
    <li key={id}><a href={`#${id}`}><span aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>{label}</a></li>,
  )}</ol></nav>;
}

export function LegalPage({ title, summary, summaryPoints, contents, children, operator }: {
  title: string; summary: string; summaryPoints: readonly string[]; contents: Contents;
  children: ReactNode; operator: ReturnType<typeof legalOperator>;
}) {
  return <>
    <PublicHeader active={title === "Privacy Policy" ? "privacy" : "terms"} />
    <main className="legal-page" id="legal-document">
      <header className="legal-heading">
        {operator && <p className="eyebrow">{operator.name}</p>}
        <h1>{title}</h1><p className="legal-intro">{summary}</p>
        <p className="legal-updated">Updated <time dateTime="2026-12-29">December 29, 2026</time></p>
        {!operator && <p className="notice">Template for a self-hosted deployment. The operator needs to publish their contact details and review this text before opening sign-in to the community.</p>}
      </header>
      <div className="legal-layout">
        <aside className="legal-sidebar" aria-label="Document navigation">
          <span className="legal-contents-title">On this page</span><ContentsLinks contents={contents} />
          {operator && <div className="legal-contact-note"><strong>Have a question?</strong><LegalContact email={operator.email} /></div>}
        </aside>
        <div className="legal-reading-column">
          {/* Only navigation collapses on small screens; the policy text always stays directly readable. */}
          <details className="legal-mobile-contents"><summary>On this page <span>{contents.length} sections</span></summary><ContentsLinks contents={contents} /></details>
          <section className="legal-overview" aria-labelledby="legal-overview-title">
            <span className="eyebrow">Quick read</span><h2 id="legal-overview-title">The essentials</h2>
            <ul>{summaryPoints.map((point) => <li key={point}>{point}</li>)}</ul>
            <p className="legal-summary-note">This summary is a guide, not a replacement for the full document below.</p>
          </section>
          <article className="legal-prose" aria-label={title}>{children}</article>
          <div className="legal-end">{operator && <span>Contact <LegalContact email={operator.email} /> for questions or privacy requests.</span>}<a href="#legal-document">Back to top ↑</a></div>
        </div>
      </div>
    </main>
  </>;
}
