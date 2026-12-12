import type { Metadata } from "next";
import { publisher } from "@community-bot/ui/brand";
import Link from "next/link";
import GuideNavigation from "../components/guide-navigation";
import "./style.css";
import "@community-bot/ui/brand.css";
import "./brand.css";

export const metadata: Metadata = {
  title: { default: "Community Bot | Documentation", template: "%s | Community Bot" },
  publisher: publisher.name,
  description:
    "A simple Discord and Twitch bot for one creator. Setup, connections, and deployment.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  const basePath =
    process.env.GITHUB_ACTIONS === "true" ? "/community-bot" : "";
  return (
    <html lang="en">
      <body>
        <a className="skip" href="#content">
          Skip to content
        </a>
        <header>
          <Link href="/" prefetch={false} className="brand">
            <img
              src={`${basePath}/brand/logo.svg`}
              alt="MrDemonWolf"
              width="42"
              height="42"
            />
            <span>
              Community Bot <small>FIELD GUIDE</small>
            </span>
          </Link>
          <a href="https://github.com/mrdemonwolf/community-bot">
            GitHub ↗
          </a>
        </header>
        <div className="shell">
          <aside>
            <p className="eyebrow">GET CONNECTED</p>
            <GuideNavigation />
            <p className="aside-note">
              One creator.
              <br />
              Two connections.
              <br />
              Your dashboard.
            </p>
          </aside>
          <main id="content" tabIndex={-1}>{children}</main>
        </div>
        <footer>
          <span>Community Bot · © {new Date().getUTCFullYear()} <a href={publisher.url}>{publisher.name}</a></span>
          <span>Open documentation. Keep credentials private.</span>
        </footer>
      </body>
    </html>
  );
}
