"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Branch } from "@/lib/types";
import { useAuth, useT } from "./Providers";
import { Logo } from "./Logo";

const REPO_URL = "https://github.com/melomilk/gymbooking_bis";

// +77270000001 -> +7 727 000 00 01 (shown only; the tel: link keeps the raw number)
function formatPhone(p: string): string {
  const d = p.replace(/\D/g, "");
  if (d.length !== 11) return p;
  return `+${d[0]} ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7, 9)} ${d.slice(9)}`;
}

// Simple line icons, 20x20, drawn for this footer.
const icon = { width: 18, height: 18, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor",
  strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };

const PinIcon = () => (
  <svg {...icon}><path d="M10 18s-5.5-5.2-5.5-9.5a5.5 5.5 0 0 1 11 0C15.5 12.8 10 18 10 18Z" /><circle cx="10" cy="8.5" r="2" /></svg>
);
const PhoneIcon = () => (
  <svg {...icon}><path d="M4.5 2.5h3l1.5 4-2 1.3a9 9 0 0 0 5.2 5.2l1.3-2 4 1.5v3a1.5 1.5 0 0 1-1.6 1.5A15 15 0 0 1 3 4.1 1.5 1.5 0 0 1 4.5 2.5Z" /></svg>
);
const CodeIcon = () => (
  <svg {...icon}><path d="m7 6-4 4 4 4M13 6l4 4-4 4M11 4l-2 12" /></svg>
);
const ArrowIcon = () => (
  <svg {...icon} width={14} height={14}><path d="M6 14 14 6M7 6h7v7" /></svg>
);
const UpIcon = () => (
  <svg {...icon} width={16} height={16}><path d="M10 16V4M5 9l5-5 5 5" /></svg>
);

export default function Footer() {
  const { t } = useT();
  const { me } = useAuth();
  const [branches, setBranches] = useState<Branch[]>([]);

  // branches are public (RLS: "branches readable by all"), so this works for guests too
  useEffect(() => {
    let alive = true;
    api.listBranches().then((b) => { if (alive) setBranches(b); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // same role rules as the header navigation
  const links: { href: string; label: string }[] = [{ href: "/", label: t("nav_classes") }];
  if (me) links.push({ href: "/profile", label: t("nav_profile") });
  if (me?.role === "Member" || me?.role === "Trainer") links.push({ href: "/rewards", label: t("nav_rewards") });
  if (me?.role === "Trainer") links.push({ href: "/trainer", label: t("nav_trainer") });
  if (me?.role === "Receptionist") links.push({ href: "/receptionist", label: t("nav_receptionist") });
  if (me?.role === "Admin") links.push({ href: "/admin", label: t("nav_admin") });
  if (!me) links.push({ href: "/login", label: t("login") });

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-top">
          <div className="footer-brand">
            <Link href="/" className="footer-logo" aria-label="PulseGym">
              <Logo />
            </Link>
            <p className="footer-tagline">{t("footer_tagline")}</p>
          </div>

          <div className="footer-col footer-branches">
            <h3>{t("footer_branches")}</h3>
            <ul>
              {branches.map((b) => (
                <li key={b.branch_id}>
                  <span className="footer-branch-name">{b.branch_name}</span>
                  <a className="footer-line" target="_blank" rel="noopener noreferrer" title={t("footer_on_map")}
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.address)}`}>
                    <PinIcon /><span>{b.address}</span>
                  </a>
                  {b.phone_number && (
                    <a className="footer-line" href={`tel:${b.phone_number.replace(/[^\d+]/g, "")}`}>
                      <PhoneIcon /><span>{formatPhone(b.phone_number)}</span>
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="footer-col">
            <h3>{t("footer_nav")}</h3>
            <ul>
              {links.map((l) => (
                <li key={l.href}><Link href={l.href} className="footer-link">{l.label}</Link></li>
              ))}
            </ul>
          </div>

          <div className="footer-col">
            <h3>{t("footer_project")}</h3>
            <p className="footer-note">{t("footer_project_note")}</p>
            <a className="footer-pill" href={REPO_URL} target="_blank" rel="noopener noreferrer">
              <CodeIcon /><span>{t("footer_source")}</span><ArrowIcon />
            </a>
          </div>
        </div>

        <div className="footer-bottom">
          <span suppressHydrationWarning>© {new Date().getFullYear()} PulseGym</span>
          <button type="button" className="footer-top-btn" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>
            <UpIcon /><span>{t("footer_to_top")}</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
