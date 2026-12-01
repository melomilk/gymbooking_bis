// Notification bell: built in the browser from data the member can already read
// (own bookings, buddy invitations, "right now in the club"). No new table is needed.
// A "friend" = someone you went to a class with through "Going with a friend" (invite Accepted).
import type { BookingRow, Branch, BuddyInvite, ClubNow, WaitlistEntry } from "./types";
import { FREE_CANCEL_MS, dayKey } from "./format";

/** "Your class is soon" appears this long before the start (= the free-cancellation window, FR-06). */
export const CLASS_SOON_MS = FREE_CANCEL_MS;
/** "Few people in the club" is shown only while the gym is open (Almaty hours). */
export const QUIET_HOURS = { from: 7, to: 22 } as const;
/** An accepted invitation is shown as "new friend" for this long. */
export const NEW_FRIEND_MS = 7 * 24 * 3600_000;
export const NOTIF_MAX = 20;

export type Notif =
  | { id: string; kind: "class_soon"; at: string; href: string; className: string; branchName: string; startTime: string }
  | { id: string; kind: "friend_in_club"; at: string; href: string; name: string; branchName: string }
  | { id: string; kind: "club_quiet"; at: string; href: string; branchName: string; present: number; capacity: number }
  | { id: string; kind: "buddy_invite"; at: string; href: string; name: string; className: string; startTime: string }
  | { id: string; kind: "new_friend"; at: string; href: string; name: string; className: string }
  | { id: string; kind: "place_free"; at: string; href: string; className: string; branchName: string; startTime: string };

export type NotifInput = {
  now: number;
  bookings: BookingRow[];
  invites: BuddyInvite[];
  /** clubNow() of every branch (null = migration not applied) */
  clubs: { branch: Branch; club: ClubNow | null }[];
  /** own "tell me when a place is free" subscriptions (optional: [] without the migration) */
  waitlist?: WaitlistEntry[];
};

const almatyHour = (ms: number) => (new Date(ms).getUTCHours() + 5) % 24;

/** Names of people the member trained with through an accepted invitation ("Aruzhan B."). */
export function friendNames(invites: BuddyInvite[]): Set<string> {
  const s = new Set<string>();
  for (const i of invites) {
    if (i.status !== "Accepted") continue;
    const n = i.direction === "sent" ? i.friend_name : i.inviter_name;
    if (n) s.add(n);
  }
  return s;
}

/** Branch the member usually goes to: the one of the latest booking. */
export function homeBranchId(bookings: BookingRow[]): number | null {
  const last = [...bookings].sort((a, b) => b.start_time.localeCompare(a.start_time))[0];
  return last?.branch_id ?? null;
}

export function buildNotifications({ now, bookings, invites, clubs, waitlist = [] }: NotifInput): Notif[] {
  const out: Notif[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();

  // 1. "You have a class in less than 3 hours"
  for (const b of bookings) {
    const start = Date.parse(b.start_time);
    if (b.booking_status !== "Confirmed" || b.session_cancelled_at) continue;
    if (start <= now || start - now > CLASS_SOON_MS) continue;
    out.push({ id: `class_soon:${b.booking_id}`, kind: "class_soon", at: iso(start - CLASS_SOON_MS), href: "/profile",
      className: b.class_name, branchName: b.branch_name, startTime: b.start_time });
  }

  // 2. "Your friend is in the club" (only friends with a public profile are visible)
  const friends = friendNames(invites);
  for (const { branch, club } of clubs) {
    for (const p of club?.people ?? []) {
      if (!friends.has(p.name)) continue;
      out.push({ id: `friend_in_club:${p.member_id}:${p.entered_at}`, kind: "friend_in_club", at: p.entered_at, href: "/",
        name: p.name, branchName: branch.branch_name });
    }
  }

  // 3. "Few people in your branch now, come and train" (once a day, while the gym is open)
  const home = homeBranchId(bookings);
  const h = almatyHour(now);
  const homeClub = clubs.find((c) => c.branch.branch_id === home);
  if (homeClub?.club?.load === "low" && h >= QUIET_HOURS.from && h < QUIET_HOURS.to) {
    out.push({ id: `club_quiet:${home}:${dayKey(iso(now))}`, kind: "club_quiet", at: iso(now), href: "/",
      branchName: homeClub.branch.branch_name, present: homeClub.club.present, capacity: homeClub.club.capacity });
  }

  // 4. Invitations: someone invites me / someone accepted mine (= new friend)
  for (const i of invites) {
    if (i.direction === "received" && i.status === "Pending" && Date.parse(i.expires_at) > now) {
      out.push({ id: `buddy_invite:${i.invite_id}`, kind: "buddy_invite", at: i.created_at, href: "/profile",
        name: i.inviter_name, className: i.class_name, startTime: i.start_time });
    }
    if (i.direction === "sent" && i.status === "Accepted" && i.friend_name) {
      const at = i.responded_at ?? i.created_at;
      if (now - Date.parse(at) > NEW_FRIEND_MS) continue;
      out.push({ id: `new_friend:${i.invite_id}`, kind: "new_friend", at, href: "/profile",
        name: i.friend_name, className: i.class_name });
    }
  }

  // 5. "A place freed up" in a class I subscribed to (still subscribed, class not started).
  // The id has the time, so a place freeing up again later is a new notification.
  for (const w of waitlist) {
    if (w.status !== "Waiting" || !w.notified_at || Date.parse(w.start_time) <= now) continue;
    out.push({ id: `place_free:${w.entry_id}:${w.notified_at}`, kind: "place_free", at: w.notified_at, href: "/",
      className: w.class_name, branchName: w.branch_name, startTime: w.start_time });
  }

  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, NOTIF_MAX);
}

// ---------- read / unread, kept per member in this browser ----------
const readKey = (memberId: number) => `gym-notif-read:${memberId}`;

export function loadRead(memberId: number): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(readKey(memberId)) ?? "[]") as string[]); }
  catch { return new Set(); }
}

export function saveRead(memberId: number, ids: Set<string>) {
  // keep only the last 200 ids so the key doesn't grow forever
  try { localStorage.setItem(readKey(memberId), JSON.stringify([...ids].slice(-200))); } catch { /* ignore */ }
}
