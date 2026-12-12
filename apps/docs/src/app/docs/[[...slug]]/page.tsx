import Link from "next/link";

// GitHub Pages serves static files, so each old guide needs a real HTML entry.
const guides: Record<string, string[]> = {
  "/": ["", "how-it-works", "getting-started/setup-wizard", "getting-started/troubleshooting", "web-dashboard", "development/architecture"],
  "/local/": ["getting-started/installation", "getting-started/environment-variables", "development/database"],
  "/dokploy/": ["getting-started/docker", "deployment", "deployment/coolify", "deployment/docker-compose", "deployment/vps", "development/health-checks"],
  "/discord/": ["getting-started/create-discord-app", "discord-bot", "discord-bot/slash-commands", "web-dashboard/discord-settings"],
  "/twitch/": ["getting-started/create-twitch-app", "twitch-bot", "twitch-bot/built-in-commands", "twitch-bot/stream-status"],
  "/chat/#commands": ["twitch-bot/database-commands"],
  "/chat/#timers": ["twitch-bot/timers"],
  "/features/": ["twitch-bot/access-levels", "web-dashboard/user-management", "web-dashboard/public-pages"],
  "/#previous-version": [
    "development/event-bus", "web-dashboard/audit-log", "web-dashboard/queue-management", "discord-bot/twitch-notifications",
    ...["ai-shoutouts", "counters", "giveaways", "importing-commands", "moderation", "polls", "queue-system",
      "quotes", "response-variables", "song-requests"].map((name) => `twitch-bot/${name}`),
  ],
};

export function generateStaticParams() {
  return Object.values(guides).flat().map((path) => ({ slug: path ? path.split("/") : [] }));
}

export default async function LegacyGuide({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params;
  const target = Object.keys(guides).find((url) => guides[url]?.includes(slug.join("/"))) ?? "/";
  const base = process.env.GITHUB_ACTIONS === "true" ? "/community-bot" : "";
  return <>
    <meta httpEquiv="refresh" content={`0;url=${base}${target}`} />
    <h1>This guide has moved</h1>
    <Link href={target}>Open the updated Community Bot guide</Link>
  </>;
}
