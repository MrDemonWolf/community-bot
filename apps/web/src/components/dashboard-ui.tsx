import type { Platform, Role } from "@community-bot/core/permissions";
import { Gamepad2, Radio } from "lucide-react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { InlineSpinner } from "./loading-state";

export const roleNames: Record<Role, string> = {
  admin: "Admin", moderator: "Mod", lead_moderator: "Legacy lead moderator",
  viewer: "Viewer", vip: "VIP", subscriber: "Subscriber",
};

export function PageHeading({ eyebrow, title, description, actions }: {
  eyebrow?: string; title: ReactNode; description: ReactNode; actions?: ReactNode;
}) {
  return <header className="page-heading"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}
    <h1>{title}</h1><p>{description}</p></div>{actions && <div className="actions">{actions}</div>}</header>;
}

export function Panel({ className, ...props }: ComponentPropsWithoutRef<"section">) {
  return <section {...props} className={className ? `panel ${className}` : "panel"} />;
}

export function StatusBadge({ children, good = false }: { children: ReactNode; good?: boolean }) {
  return <span className={good ? "status good" : "status"}>{children}</span>;
}

export function FeatureToggle({ label, enabled, saving, disabled, onClick }: {
  label: string; enabled: boolean; saving: boolean; disabled: boolean; onClick: () => void;
}) {
  return <button type="button" role="switch" className="feature-toggle" aria-checked={enabled}
    aria-label={label} aria-busy={saving} disabled={disabled || saving} onClick={onClick}>
    {saving ? <InlineSpinner /> : <span className="toggle-track" aria-hidden="true" />}
    {saving ? "Saving…" : enabled ? "On" : "Off"}
  </button>;
}

export function PlatformIcon({ platform }: { platform: Platform }) {
  const Icon = platform === "discord" ? Gamepad2 : Radio;
  return <span className={`service-icon platform-${platform}`} aria-hidden="true"><Icon size={21} /></span>;
}
