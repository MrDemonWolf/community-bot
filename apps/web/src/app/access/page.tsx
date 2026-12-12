import { auth } from "@community-bot/auth";
import { getSettings } from "@community-bot/db/settings";
import { identityApp } from "@/lib/identity-oauth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Access from "./access";

export default async function AccessPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.emailVerified) redirect("/login");
  const settings = await getSettings();
  return <Access userName={session.user.name} configured={{
    twitch: Boolean(identityApp("twitch", settings)),
    discord: Boolean(identityApp("discord", settings)),
  }} />;
}
