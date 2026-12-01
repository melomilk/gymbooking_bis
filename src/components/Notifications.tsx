"use client";
// Bell in the header with a dropdown of notifications (see src/lib/notifications.ts).
// Refreshes every minute while the page is open.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useAuth, useT } from "./Providers";
import { fmtDayShort, fmtTime } from "@/lib/format";
import { buildNotifications, loadRead, saveRead, type Notif } from "@/lib/notifications";

const REFRESH_MS = 60_000;

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path fill="currentColor" d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1z" />
    </svg>
  );
}

const ICON: Record<Notif["kind"], string> = {
  class_soon: "⏰", friend_in_club: "👋", club_quiet: "🟢", buddy_invite: "✉️", new_friend: "🤝", place_free: "🔔",
};

export default function NotificationBell() {
  const { me } = useAuth();
  const { t, lang } = useT();
  const router = useRouter();
  const [items, setItems] = useState<Notif[]>([]);
  const [read, setRead] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const boxRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const [bookings, invites, branches, waitlist] = await Promise.all([
      api.myBookings(me.member_id).catch(() => []),
      api.myBuddyInvites().catch(() => []),
      api.listBranches().catch(() => []),
      api.myWaitlist().catch(() => []),
    ]);
    const clubs = await Promise.all(branches.map(async (branch) => ({ branch, club: await api.clubNow(branch.branch_id).catch(() => null) })));
    const ts = Date.now();
    setNow(ts);
    setItems(buildNotifications({ now: ts, bookings, invites, clubs, waitlist }));
  }, [me]);

  useEffect(() => {
    if (!me) return;
    setRead(loadRead(me.member_id));
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [me, load]);

  // close on click outside / Escape
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onClick); document.removeEventListener("keydown", onKey); };
  }, [open]);

  // staff don't book classes, so the bell is for members and trainers
  if (!me || (me.role !== "Member" && me.role !== "Trainer")) return null;

  const markRead = (ids: string[]) => {
    const next = new Set(read);
    ids.forEach((id) => next.add(id));
    setRead(next);
    saveRead(me.member_id, next);
  };
  const unread = items.filter((n) => !read.has(n.id)).length;

  const left = (startIso: string) => {
    const min = Math.max(1, Math.round((Date.parse(startIso) - now) / 60_000));
    return min >= 60 ? t("notif_left_hm", { h: Math.floor(min / 60), m: min % 60 }) : t("notif_left_m", { m: min });
  };

  const text = (n: Notif) => {
    switch (n.kind) {
      case "class_soon": return t("notif_class_soon", { class: n.className, time: fmtTime(n.startTime), left: left(n.startTime), branch: n.branchName });
      case "friend_in_club": return t("notif_friend_in_club", { name: n.name, branch: n.branchName });
      case "club_quiet": return t("notif_club_quiet", { branch: n.branchName, present: n.present, capacity: n.capacity });
      case "buddy_invite": return t("notif_buddy_invite", { name: n.name, class: n.className, day: fmtDayShort(n.startTime, lang), time: fmtTime(n.startTime) });
      case "new_friend": return t("notif_new_friend", { name: n.name, class: n.className });
      case "place_free": return t("notif_place_free", { class: n.className, day: fmtDayShort(n.startTime, lang), time: fmtTime(n.startTime), branch: n.branchName });
    }
  };

  return (
    <div className="notif" ref={boxRef}>
      <button className="notif-bell" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        aria-label={unread ? t("notif_open_unread", { n: unread }) : t("notif_open")}>
        <BellIcon />
        {unread > 0 && <span className="notif-badge">{unread > 9 ? "9+" : unread}</span>}
      </button>

      {open && (
        <div className="notif-panel" role="dialog" aria-label={t("notif_title")}>
          <div className="notif-head">
            <strong>{t("notif_title")}</strong>
            {unread > 0 && <button className="link small" onClick={() => markRead(items.map((n) => n.id))}>{t("notif_mark_all")}</button>}
          </div>
          {items.length === 0 ? (
            <p className="muted small notif-empty">{t("notif_empty")}</p>
          ) : (
            <ul className="notif-list">
              {items.map((n) => (
                <li key={n.id}>
                  <button className={`notif-item ${read.has(n.id) ? "" : "unread"} ${n.kind}`}
                    onClick={() => { markRead([n.id]); setOpen(false); router.push(n.href); }}>
                    <span className="notif-icon" aria-hidden="true">{ICON[n.kind]}</span>
                    <span className="notif-text">
                      {text(n)}
                      <span className="muted notif-time">{fmtDayShort(n.at, lang)}, {fmtTime(n.at)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
