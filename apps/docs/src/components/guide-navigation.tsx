"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { useRef, useState } from "react";

const guides = [
  [null, "Start here"],
  ["local", "Local setup"],
  ["dokploy", "Dokploy setup"],
  ["discord", "Discord setup"],
  ["twitch", "Twitch setup"],
  ["chat", "Commands & timers"],
  ["features", "Staff & features"],
] as const;

export default function GuideNavigation() {
  const active = useSelectedLayoutSegment();
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div onKeyDown={(event) => {
      if (expanded && event.key === "Escape") {
        setExpanded(false);
        trigger.current?.focus();
      }
    }}>
      <button className="guide-toggle" ref={trigger} type="button" aria-controls="guides"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span>Guide menu</span>
        <span>{guides.find(([segment]) => segment === active)?.[1]}</span>
      </button>
      <nav id="guides" aria-label="Documentation">
        {guides.map(([segment, title], index) => (
          <Link prefetch={false} key={title} href={segment ? `/${segment}/` : "/"}
            aria-current={active === segment ? "page" : undefined} onNavigate={() => setExpanded(false)}>
            {String(index + 1).padStart(2, "0")} <span>{title}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
