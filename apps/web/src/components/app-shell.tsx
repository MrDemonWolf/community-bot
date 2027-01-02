"use client";

import { LogOut, Menu, MoreHorizontal, X } from "lucide-react";
import type { Subject } from "@community-bot/core/permissions";
import { publisher } from "@community-bot/ui/brand";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type MouseEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { trpc } from "@/utils/trpc";
import { navigationFor, settingsSectionsFor, type NavigationItem } from "./navigation";
import { Modal } from "./modal";
import { UserAvatar } from "./user-avatar";

export default function AppShell({ children, userName, botName: initialBotName, access, publicPageEnabled }: {
  children: React.ReactNode;
  userName: string;
  botName: string;
  access: Subject;
  publicPageEnabled: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // Follow the overview's existing refreshes without starting a second poll.
  const { data: preferences } = useQuery(trpc.settings.get.queryOptions(undefined, {
    enabled: false, select: ({ botName, publicPageEnabled }) => ({ botName, publicPageEnabled }),
  }));
  const botName = preferences?.botName ?? initialBotName;
  const subtitle = botName === "Community Bot" ? `by ${publisher.name}` : botName;
  const brand = <span>Community Bot<small title={subtitle}>{subtitle}</small></span>;
  const [ready, setReady] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  const [settingsHash, setSettingsHash] = useState("");
  const navigation = navigationFor(access, preferences?.publicPageEnabled ?? publicPageEnabled);
  const primary = navigation.filter((item) => item.section === "primary");
  const secondaryActive = navigation.some((item) => item.section !== "primary" && item.href === pathname);
  const onSettings = pathname === "/dashboard/settings";
  const settingsSections = settingsSectionsFor(access);
  const selectedSetting = settingsSections.find((section) => section.id === settingsHash)?.id ?? settingsSections[0]?.id;

  // Server-rendered menu triggers stay disabled until their dialog handlers are hydrated.
  useEffect(() => { setReady(true); }, []);
  useEffect(() => { setMoreOpen(false); }, [pathname]);
  useEffect(() => {
    const update = () => setSettingsHash(window.location.hash.slice(1));
    update();
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => { window.removeEventListener("hashchange", update); window.removeEventListener("popstate", update); };
  }, [pathname]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) setMoreOpen(false); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  async function signOut() {
    setSigningOut(true); setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) throw new Error(result.error.message || "Sign out failed. Please try again.");
      setMoreOpen(false); router.push("/login"); router.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Sign out failed. Please try again."); }
    finally { setSigningOut(false); }
  }

  function navigate(item: NavigationItem, event: MouseEvent<HTMLAnchorElement>) {
    if (item.id === "settings" && onSettings && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      window.location.hash = "profile-picture";
    }
    setMoreOpen(false);
  }

  return <div className="app-shell">
    <a href="#main" className="skip-link">Skip to content</a>
    <aside className="sidebar">
      <Link href="/dashboard" className="brand shell-brand">
        <img src="/brand/logo.svg" alt="" width="36" height="36" />
        {brand}
      </Link>
      <nav aria-label="Main navigation">
        <div className="sidebar-menu">
          <div className="sidebar-primary">
            {primary.map((item) => <NavigationLink key={item.id} item={item} active={pathname === item.href} />)}
          </div>
          {navigation.filter((item) => item.section === "tools").map((item) => <div key={item.id}>
            <NavigationLink item={item} active={pathname === item.href} onNavigate={(event) => navigate(item, event)} />
            {item.id === "settings" && onSettings && <nav className="settings-submenu" aria-label="Settings sections">
              {settingsSections.map((section) => <a key={section.id} href={"#" + section.id} aria-current={selectedSetting === section.id ? "location" : undefined}>{section.label}</a>)}
            </nav>}
          </div>)}
        </div>
        <div className="sidebar-personal">
          {navigation.filter((item) => item.section === "account").map((item) => <NavigationLink key={item.id} item={item} active={pathname === item.href} />)}
        </div>
      </nav>
      <div className="sidebar-bottom">
        <div className="account">
          <UserAvatar userName={userName} />
          <div><strong title={userName}>{userName}</strong><small>{access.owner ? "Creator" : "Staff"}</small></div>
          <button type="button" title="Sign out" aria-label="Sign out" disabled={signingOut} onClick={signOut}><LogOut size={18} /></button>
        </div>
        {error && <p className="shell-error" role="alert">{error}</p>}
      </div>
    </aside>
    <div className="workspace-frame">
      <header className="mobile-topbar"><Link href="/dashboard" className="brand shell-brand"><img src="/brand/logo.svg" alt="" width="33" height="33" />{brand}</Link><button type="button" className="shell-icon-button" aria-label="Open menu" aria-haspopup="dialog" aria-controls="more-title-dialog" aria-expanded={moreOpen} disabled={!ready} onClick={() => setMoreOpen(true)}><Menu size={23} /></button></header>
      <main id="main" className="workspace">{children}</main>
    </div>
    <nav className="mobile-tabs" aria-label="Primary navigation">
      {primary.map((item) => <NavigationLink key={item.id} item={item} active={pathname === item.href} mobile />)}
      <button type="button" aria-haspopup="dialog" aria-controls="more-title-dialog" aria-expanded={moreOpen} data-active={secondaryActive || moreOpen || undefined} disabled={!ready} onClick={() => setMoreOpen(true)}><MoreHorizontal size={23} /><span>More</span></button>
    </nav>
    <Modal open={moreOpen} onClose={() => setMoreOpen(false)} labelledBy="more-title" className="more-dialog">
      <div className="more-sheet"><div className="sheet-handle" aria-hidden="true" /><div className="more-heading"><h2 id="more-title">More</h2><button type="button" autoFocus className="shell-icon-button" aria-label="Close menu" onClick={() => setMoreOpen(false)}><X size={23} /></button></div>
        <div className="more-profile"><UserAvatar userName={userName} size={40} /><div><strong>{userName}</strong><span>{access.owner ? "Creator" : "Staff"} · {botName}</span></div></div>
        <nav aria-label="More navigation">{(["tools", "account"] as const).map((section) => {
          const items = navigation.filter((item) => item.section === section);
          return items.length ? <section className="more-group" key={section}><h3>{section === "tools" ? "Tools" : "Account & community"}</h3><div>{items.map((item) => <NavigationLink key={item.id} item={item} active={pathname === item.href} onNavigate={(event) => navigate(item, event)} />)}</div></section> : null;
        })}</nav>
        {error && <p role="alert" className="notice error">{error}</p>}<button type="button" className="button more-signout" disabled={signingOut} onClick={signOut}><LogOut size={18} />{signingOut ? "Signing out…" : "Sign out"}</button>
      </div>
    </Modal>
  </div>;
}

function NavigationLink({ item, active, mobile, onNavigate }: { item: NavigationItem; active: boolean; mobile?: boolean; onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  const Icon = item.icon;
  return <Link href={item.href} aria-current={active ? "page" : undefined} target={item.external ? "_blank" : undefined} rel={item.external ? "noreferrer" : undefined} onClick={onNavigate}><Icon size={mobile ? 23 : 19} aria-hidden="true" /><span>{mobile ? item.mobileLabel ?? item.label : item.label}</span>{item.external && <span className="nav-external" aria-hidden="true">↗</span>}</Link>;
}
