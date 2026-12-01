// Notification bell: pure logic in src/lib/notifications.ts (no API calls).
import { describe, it, expect } from "vitest";
import { buildNotifications, friendNames, NOTIF_MAX } from "../../src/lib/notifications";
import type { BookingRow, Branch, BuddyInvite, ClubNow, WaitlistEntry } from "../../src/lib/types";
import { H, DAY } from "./helpers";

// 2026-12-01 12:00 in Almaty (07:00 UTC): the gym is open
const NOW = Date.parse("2026-12-01T07:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const BR: Branch = { branch_id: 1, branch_name: "Downtown", address: "", phone_number: "" };

const booking = (o: Partial<BookingRow>): BookingRow => ({
  booking_id: 1, member_id: 10, session_id: 1, booking_status: "Confirmed", booking_time: iso(NOW - DAY),
  cancelled_at: null, fee_forfeited: false, member_fullname: "Test User", class_name: "Yoga", trainer_id: 1,
  trainer_name: "T", branch_id: 1, branch_name: "Downtown", room_name: "A", start_time: iso(NOW + 2 * H),
  end_time: iso(NOW + 3 * H), ...o,
});
const invite = (o: Partial<BuddyInvite>): BuddyInvite => ({
  invite_id: 1, direction: "sent", inviter_booking_id: 1, session_id: 1, friend_phone: "+77015550202",
  inviter_name: "Test U.", friend_name: "Aruzhan B.", status: "Accepted", created_at: iso(NOW - DAY),
  expires_at: iso(NOW - DAY + 2 * H), responded_at: iso(NOW - DAY + H), friend_booking_id: 2, bonus_at: null,
  class_name: "HIIT", trainer_name: "T", branch_name: "Downtown", room_name: "A", start_time: iso(NOW - 12 * H), end_time: iso(NOW - 11 * H), ...o,
});
const club = (o: Partial<ClubNow>): ClubNow => ({ branch_id: 1, present: 5, capacity: 60, load: "low", people: [], hidden: 5, ...o });
const kinds = (n: { kind: string }[]) => n.map((x) => x.kind).sort();

describe("Notification bell", () => {
  it("TC-49 class soon: only confirmed, not cancelled, starting within 3 hours", () => {
    const n = buildNotifications({ now: NOW, invites: [], clubs: [], bookings: [
      booking({ booking_id: 1, start_time: iso(NOW + 2 * H) }),                        // yes
      booking({ booking_id: 2, start_time: iso(NOW + 4 * H) }),                        // too far
      booking({ booking_id: 3, start_time: iso(NOW - H) }),                            // already started
      booking({ booking_id: 4, booking_status: "Cancelled" }),                         // cancelled by member
      booking({ booking_id: 5, session_cancelled_at: iso(NOW - H) }),                  // class cancelled by gym
    ] });
    expect(n.map((x) => x.id)).toEqual(["class_soon:1"]);
  });

  it("TC-50 friend in the club: only people from accepted invitations", () => {
    const invites = [invite({}), invite({ invite_id: 2, friend_name: "Dana K.", status: "Declined" })];
    expect([...friendNames(invites)]).toEqual(["Aruzhan B."]);
    const people = [
      { member_id: 20, name: "Aruzhan B.", initials: "AB", visits: 3, entered_at: iso(NOW - 30 * 60_000) },
      { member_id: 21, name: "Dana K.", initials: "DK", visits: 1, entered_at: iso(NOW - 10 * 60_000) },
    ];
    const n = buildNotifications({ now: NOW, bookings: [], invites, clubs: [{ branch: BR, club: club({ load: "high", people }) }] });
    expect(n.filter((x) => x.kind === "friend_in_club").map((x) => x.id)).toEqual([`friend_in_club:20:${people[0].entered_at}`]);
  });

  it("TC-51 few people: home branch with low load, only during opening hours, once a day", () => {
    const bookings = [booking({ start_time: iso(NOW - 2 * DAY), booking_status: "Attended" })];
    const low = [{ branch: BR, club: club({ load: "low" }) }];
    const n = buildNotifications({ now: NOW, bookings, invites: [], clubs: low });
    expect(n.map((x) => x.id)).toEqual(["club_quiet:1:2026-12-01"]);
    // busy branch → nothing
    expect(buildNotifications({ now: NOW, bookings, invites: [], clubs: [{ branch: BR, club: club({ load: "medium" }) }] })).toEqual([]);
    // 23:00 in Almaty → closed, nothing
    expect(buildNotifications({ now: NOW + 11 * H, bookings, invites: [], clubs: low })).toEqual([]);
    // no bookings yet → no home branch → nothing
    expect(buildNotifications({ now: NOW, bookings: [], invites: [], clubs: low })).toEqual([]);
  });

  it("TC-52 invitations: open received invite, new friend within 7 days, newest first and capped", () => {
    const invites = [
      invite({ invite_id: 1 }),                                                                  // new friend (1 day ago)
      invite({ invite_id: 2, responded_at: iso(NOW - 8 * DAY) }),                                // too old
      invite({ invite_id: 3, direction: "received", status: "Pending", inviter_name: "Dana K.",
        created_at: iso(NOW - 10 * 60_000), expires_at: iso(NOW + H) }),                         // open invite
      invite({ invite_id: 4, direction: "received", status: "Pending", expires_at: iso(NOW - 1) }), // hold is over
    ];
    const n = buildNotifications({ now: NOW, bookings: [], invites, clubs: [] });
    expect(n.map((x) => x.id)).toEqual(["buddy_invite:3", "new_friend:1"]);
    expect(kinds(n)).toEqual(["buddy_invite", "new_friend"]);

    const many = Array.from({ length: 30 }, (_, i) => booking({ booking_id: i + 1, start_time: iso(NOW + H + i * 60_000) }));
    expect(buildNotifications({ now: NOW, bookings: many, invites: [], clubs: [] })).toHaveLength(NOTIF_MAX);
  });

  it("TC-56 place free: only active subscriptions with notified_at and a class that has not started", () => {
    const sub = (o: Partial<WaitlistEntry>): WaitlistEntry => ({
      entry_id: 1, session_id: 1, booking_id: null, status: "Waiting", promoted_auto: false, status_reason: null,
      position: 1, created_at: iso(NOW - DAY), updated_at: iso(NOW - 10 * 60_000), notified_at: iso(NOW - 10 * 60_000),
      class_name: "Pilates", trainer_name: "T", branch_name: "Downtown", room_name: "A",
      start_time: iso(NOW + DAY), end_time: iso(NOW + DAY + H), ...o,
    });
    const waitlist = [
      sub({ entry_id: 1 }),                                                   // yes
      sub({ entry_id: 2, notified_at: null }),                                // no place freed yet
      sub({ entry_id: 3, status: "Left" }),                                   // unsubscribed
      sub({ entry_id: 4, status: "Expired" }),                                // class cancelled
      sub({ entry_id: 5, status: "Promoted" }),                               // already booked it
      sub({ entry_id: 6, start_time: iso(NOW - H), end_time: iso(NOW) }),     // already started
    ];
    const n = buildNotifications({ now: NOW, bookings: [], invites: [], clubs: [], waitlist });
    expect(n.map((x) => x.id)).toEqual([`place_free:1:${iso(NOW - 10 * 60_000)}`]);
    expect(n[0]).toMatchObject({ kind: "place_free", className: "Pilates", branchName: "Downtown", href: "/" });
    // a place freeing up again later is a new notification (new id)
    const again = buildNotifications({ now: NOW, bookings: [], invites: [], clubs: [], waitlist: [sub({ entry_id: 1, notified_at: iso(NOW - 60_000) })] });
    expect(again[0].id).not.toBe(n[0].id);
  });
});
