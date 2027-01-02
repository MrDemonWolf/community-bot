import StaffAccess from "./staff-access";
import { auth } from "@community-bot/auth";
import { resolveAccess } from "@community-bot/api/access";
import { staffManagementPlatforms } from "@/components/navigation";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export default async function StaffAccessPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user.emailVerified) redirect("/login");
  const access = await resolveAccess(session.user);
  const platforms = staffManagementPlatforms(access);
  if (!platforms.length) redirect("/dashboard");
  return <StaffAccess owner={access.owner} platforms={platforms} />;
}
