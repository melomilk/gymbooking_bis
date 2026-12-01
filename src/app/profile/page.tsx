"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useAuth, useT } from "@/components/Providers";
import Toast, { type ToastMsg } from "@/components/Toast";
import Modal from "@/components/Modal";
import { FREE_CANCEL_MS, fmtDate, fmtDateTime, fmtDayShort, fmtTime } from "@/lib/format";
import { REVIEW_WINDOW_DAYS, type BookingRow, type BuddyInvite, type MyReview, type PointsSummary, type Redemption, type Result, type TrainerApplication, type WaitlistEntry } from "@/lib/types";
import type { Key } from "@/lib/i18n";
import { ReviewModal } from "@/components/Rewards";
import { levelFor } from "@/lib/rewards";
import { TrainerApplyForm } from "@/components/TrainerFields";
import { attendanceRate, fmtRate } from "@/lib/stats";
import { useSessionState } from "@/lib/useSessionState";
import { PublicProfileToggle } from "@/components/ClubNow";
import RenewMembershipModal from "@/components/RenewMembershipModal";
import { MembershipFreezeBar } from "@/components/MembershipFreeze";
import { BuddyInviteModal, ReceivedAcceptedLine, ReceivedInvites, SentInviteLine } from "@/components/Buddy";

export default function ProfilePage() {
  const router = useRouter();
  const { me, loading: authLoading, refresh } = useAuth();
  const { t, tr, lang } = useT();
  const [list, setList] = useState<BookingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<ToastMsg>(null);
  const [confirmLate, setConfirmLate] = useState<BookingRow | null>(null);
  const [app, setApp] = useState<TrainerApplication | null>(null);
  const [appError, setAppError] = useState<string | null>(null);
  // Pulse points, waitlist, reviews (each is empty if its migration is not applied yet)
  const [points, setPoints] = useState<PointsSummary | null>(null);
  const [queue, setQueue] = useState<WaitlistEntry[]>([]);
  const [reviews, setReviews] = useState<MyReview[]>([]);
  const [passes, setPasses] = useState<Redemption[]>([]);
  const [reviewing, setReviewing] = useState<BookingRow | null>(null);
  const [renewOpen, setRenewOpen] = useState(false);
  // "going with a friend" (empty without migration_buddy_invite.sql)
  const [buddies, setBuddies] = useState<BuddyInvite[]>([]);
  const [inviting, setInviting] = useState<BookingRow | null>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const [bookings, application, pts, wl, rv, red, bd] = await Promise.all([
      api.myBookings(me.member_id), api.myTrainerApplication(), api.myPoints(), api.myWaitlist(), api.myReviews(), api.myRedemptions(),
      api.myBuddyInvites().catch(() => [] as BuddyInvite[]),
    ]);
    setList(bookings);
    setApp(application);
    setPoints(pts);
    setQueue(wl);
    setReviews(rv);
    setPasses(red.filter((r) => r.kind === "late_cancel_pass" && r.status === "Active"));
    setBuddies(bd);
    setLoading(false);
  }, [me]);

  // "+ friend" on the schedule opens the invite dialog here: /profile?invite=<booking_id>
  useEffect(() => {
    if (loading) return;
    const id = Number(new URLSearchParams(window.location.search).get("invite"));
    if (!id) return;
    window.history.replaceState(null, "", "/profile");
    const b = list.find((x) => x.booking_id === id && x.booking_status === "Confirmed" && new Date(x.start_time).getTime() > Date.now());
    if (b) setInviting(b);
  }, [loading, list]);

  async function buddyResult(r: Result) {
    setToast({ ok: r.ok, text: tr(r) });
    load();
  }

  async function withdrawBuddy(i: BuddyInvite) {
    buddyResult(await api.withdrawBuddyInvite(i.invite_id));
  }

  async function leaveQueue(e: WaitlistEntry) {
    const r = await api.leaveWaitlist(e.session_id);
    setToast({ ok: r.ok, text: tr(r) });
    load();
  }

  // registration as trainer created the account but the application failed
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("app_error");
    if (!code) return;
    setAppError(tr({ code }));
    window.history.replaceState(null, "", "/profile");
  }, [tr]);

  async function applicationSent(r: Result) {
    setAppError(null);
    setToast({ ok: r.ok, text: tr(r) });
    await refresh();
    load();
  }

  useEffect(() => {
    if (authLoading) return;
    if (!me) router.replace("/login");
    else load();
  }, [authLoading, me, load, router]);

  // FR-06: free until 3 h before the start; later -> warn and ask to confirm
  async function cancel(b: BookingRow, acceptFee = false) {
    const r = await api.cancel(b.booking_id, acceptFee);
    if (r.code === "late_cancel_needs_confirm") { setConfirmLate(b); return; }
    setConfirmLate(null);
    let text = tr(r);
    // A late-cancel pass is used by the database itself; the function still answers
    // "fee forfeited", so check the booking to tell the member what really happened.
    if (r.code === "cancelled_fee_forfeited" && passes.length > 0 && me) {
      const after = (await api.myBookings(me.member_id)).find((x) => x.booking_id === b.booking_id);
      if (after && !after.fee_forfeited) text = t("cancelled_pass_used");
    }
    setToast({ ok: r.ok, text });
    load();
  }

  if (authLoading || !me || loading) return <p className="muted">{t("loading")}</p>;

  const now = Date.now();
  const upcoming = list.filter((b) => b.booking_status === "Confirmed" && new Date(b.start_time).getTime() > now)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const history = list.filter((b) => !upcoming.includes(b));

  // Progress: came vs. missed. Cancelled bookings don't count.
  const attended = list.filter((b) => b.booking_status === "Attended").length;
  const missed = list.filter((b) => b.booking_status === "No-show").length;
  const rate = attendanceRate(attended, missed);

  // an attended class can be rated from its end for 14 days
  const reviewable = (b: BookingRow) => b.booking_status === "Attended" && new Date(b.end_time).getTime() <= now
    && now - new Date(b.end_time).getTime() <= REVIEW_WINDOW_DAYS * 86400_000;
  const queueShown = queue.filter((e) => e.status === "Waiting"
    || (e.status !== "Left" && new Date(e.start_time).getTime() > now - 86400_000));
  const lv = points ? levelFor(points.lifetime) : null;
  const canBook = me.role === "Member" || me.role === "Trainer";
  const received = buddies.filter((i) => i.direction === "received" && i.status === "Pending");
  // the newest invitation I sent for this booking, and the accepted one that brought me to it
  const sentFor = (b: BookingRow) => buddies.find((i) => i.direction === "sent" && i.inviter_booking_id === b.booking_id);
  const receivedFor = (b: BookingRow) => buddies.find((i) => i.direction === "received" && i.status === "Accepted" && i.friend_booking_id === b.booking_id);

  const row = (b: BookingRow, canCancel: boolean) => {
    const freeUntil = new Date(new Date(b.start_time).getTime() - FREE_CANCEL_MS);
    const isLate = freeUntil.getTime() <= now;
    const sent = sentFor(b), got = receivedFor(b);
    // one friend per booking: a new invitation only when the last one ended without them
    const canInvite = canCancel && canBook && (!sent || (sent.status !== "Pending" && sent.status !== "Accepted"));
    return (
      <li key={b.booking_id} className="row-item" data-booking={b.booking_id}>
        <div>
          <b>{b.class_name}</b> <span className="muted">· {t("with_trainer", { name: b.trainer_name })}</span>
          <div className="small muted">{fmtDayShort(b.start_time, lang)} · {fmtTime(b.start_time)}–{fmtTime(b.end_time)} · {b.branch_name}, {b.room_name}</div>
          {canCancel && (
            <div className={`small ${isLate ? "warn-text" : "muted"}`}>
              {isLate ? t("late_cancel_note") : t("free_cancel_until", { time: `${fmtDayShort(freeUntil.toISOString(), lang)}, ${fmtTime(freeUntil.toISOString())}` })}
            </div>
          )}
          {sent && (canCancel || sent.status === "Accepted") && <SentInviteLine invite={sent} onWithdraw={withdrawBuddy} />}
          {!sent && got && <ReceivedAcceptedLine invite={got} />}
        </div>
        <div className="right">
          <span className={`pill ${b.booking_status.toLowerCase()}`}>
            {b.booking_status === "Cancelled" && b.session_cancelled_at ? t("cancelled_by_gym") : t(`bs_${b.booking_status}`)}
            {b.fee_forfeited ? ` · ${t("fee_forfeited")}` : ""}
          </span>
          {b.excuse_reason && <span className="small muted">{t("excused_label", { reason: t(`er_${b.excuse_reason}`) })}</span>}
          {canInvite && <button className="btn ghost buddy-btn" onClick={() => setInviting(b)}>👥 {t("buddy_btn")}</button>}
          {canCancel && <button className="btn ghost" onClick={() => cancel(b)}>{t("cancel_booking")}</button>}
          {reviewable(b) && (() => {
            const mine = reviews.find((r) => r.booking_id === b.booking_id);
            return mine
              ? <button className="btn ghost sm" title={t("review_edit_title")} onClick={() => setReviewing(b)}>{"★".repeat(mine.rating)} · {t("review_change")}</button>
              : <button className="btn sm" onClick={() => setReviewing(b)}>{t("review_rate")}</button>;
          })()}
        </div>
      </li>
    );
  };

  return (
    <>
      <h1>{t("profile_title")}</h1>
      <dl className="profile">
        <div><dt>{t("full_name")}</dt><dd>{me.member_name} {me.member_surname}</dd></div>
        <div><dt>{t("phone")}</dt><dd>{me.phone_number}</dd></div>
        <div><dt>{t("membership_status")}</dt><dd><span className={`pill st-${me.effective_status.toLowerCase()}`}>{t(`st_${me.effective_status}`)}</span></dd></div>
        <div><dt>{t("expiry_date")}</dt><dd>{fmtDate(me.membership_expiry, lang)}</dd></div>
        {me.role !== "Member" && <div><dt>{t("role")}</dt><dd>{t(`role_${me.role}`)}</dd></div>}
      </dl>

      {(me.role === "Member" || me.role === "Trainer") && (
        <div className={`renew-bar ${me.effective_status === "Expired" ? "expired" : ""}`} id="membership-renewal">
          <div>
            <b>
              {me.effective_status === "Expired"
                ? t("renew_expired_title")
                : me.effective_status === "Suspended"
                  ? t("renew_suspended_title")
                  : t("renew_active_title")}
            </b>
            <p className="small muted">
              {me.effective_status === "Expired"
                ? t("renew_expired_hint")
                : me.effective_status === "Suspended"
                  ? t("renew_suspended_hint")
                  : t("renew_active_hint", { date: fmtDate(me.membership_expiry, lang) })}
            </p>
          </div>
          {me.effective_status !== "Suspended" && (
            <button className="btn" onClick={() => setRenewOpen(true)}>{t("renew_btn")}</button>
          )}
        </div>
      )}

      {/* hidden without migration_membership_freeze.sql */}
      <MembershipFreezeBar me={me} onChanged={async (r) => { setToast({ ok: r.ok, text: tr(r) }); await refresh(); await load(); }} />

      {/* undefined = the club migration is not applied yet */}
      {me.is_public !== undefined && (me.role === "Member" || me.role === "Trainer") && (
        <PublicProfileToggle value={me.is_public} onResult={async (r) => { setToast({ ok: r.ok, text: tr(r) }); await refresh(); }} />
      )}

      {canBook && <ReceivedInvites invites={received} onResult={buddyResult} />}

      <TrainerApplicationBlock app={app} isMember={me.role === "Member"} error={appError} onSent={applicationSent} />

      {points && lv && (me.role === "Member" || me.role === "Trainer") && (
        <Link href="/rewards" className="points-card" id="points-card">
          <span><span className="small muted">{t("nav_rewards")}</span> <b className="points-mid">{points.balance}</b> {t("pts")}</span>
          <span className="small">{t(`level_${lv.level.id}` as Key)} · 🔥 {t("streak_weeks", { n: points.streak })}</span>
          <span className="small link-like">{t("rewards_open")} →</span>
        </Link>
      )}

      {queueShown.length > 0 && (
        <>
          <h2>{t("my_waitlist")}</h2>
          <ul className="list" id="waitlist">
            {queueShown.map((e) => (
              <li key={e.entry_id} className={`row-item ${e.status === "Promoted" && e.promoted_auto ? "promoted" : ""}`} data-waitlist={e.entry_id}>
                <div>
                  <b>{e.class_name}</b> <span className="muted">· {t("with_trainer", { name: e.trainer_name })}</span>
                  <div className="small muted">{fmtDayShort(e.start_time, lang)} · {fmtTime(e.start_time)}–{fmtTime(e.end_time)} · {e.branch_name}, {e.room_name}</div>
                  {e.status === "Promoted" && <div className="small good-text">{t("wl_promoted_note")}</div>}
                  {e.status === "Waiting" && e.notified_at && <Link className="small good-text" href="/">🔔 {t("wl_place_free_now")}</Link>}
                  {e.status === "Expired" && e.status_reason && <div className="small muted">{t(`wl_reason_${e.status_reason}` as Key)}</div>}
                </div>
                <div className="right">
                  <span className={`pill wl-${e.status.toLowerCase()}`}>
                    {t(`wl_${e.status}` as Key)}
                  </span>
                  {e.status === "Waiting" && <button className="btn ghost" onClick={() => leaveQueue(e)}>{t("wl_leave")}</button>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {attended + missed > 0 && (
        <>
          <h2>{t("my_progress")}</h2>
          <dl className="profile" id="progress">
            <div><dt>{t("stat_attended")}</dt><dd className="good-text">{attended}</dd></div>
            <div><dt>{t("stat_missed")}</dt><dd>{missed}</dd></div>
            <div><dt>{t("stat_rate")}</dt><dd>{fmtRate(rate)}</dd></div>
          </dl>
        </>
      )}

      <h2>{t("upcoming_bookings")}</h2>
      {upcoming.length === 0
        ? <p className="muted">{t("no_upcoming_bookings")} <Link href="/">{t("browse_classes")}</Link></p>
        : <ul className="list" id="upcoming">{upcoming.map((b) => row(b, true))}</ul>}
      {history.length > 0 && (<><h2>{t("history")}</h2><ul className="list" id="history">{history.map((b) => row(b, false))}</ul></>)}

      {confirmLate && (
        <Modal title={t("late_cancel_title")} onClose={() => setConfirmLate(null)} actions={<>
          <button className="btn ghost" onClick={() => setConfirmLate(null)}>{t("keep_booking")}</button>
          <button className="btn danger" onClick={() => cancel(confirmLate, true)}>{t("late_cancel_yes")}</button>
        </>}>
          <p>{passes.length > 0 ? t("late_cancel_body_pass") : t("late_cancel_body")}</p>
          <p className="small muted">{confirmLate.class_name} · {fmtDayShort(confirmLate.start_time, lang)}, {fmtTime(confirmLate.start_time)}</p>
        </Modal>
      )}
      {inviting && (
        <BuddyInviteModal booking={inviting} onClose={() => setInviting(null)}
          onDone={(r) => { setInviting(null); buddyResult(r); }} />
      )}
      {reviewing && (
        <ReviewModal booking={reviewing} existing={reviews.find((r) => r.booking_id === reviewing.booking_id)}
          onClose={() => setReviewing(null)}
          onSaved={(r) => { setReviewing(null); setToast({ ok: r.ok, text: tr(r) }); load(); }} />
      )}
      {renewOpen && (
        <RenewMembershipModal
          me={me}
          onClose={() => setRenewOpen(false)}
          onRenewed={async () => { await refresh(); await load(); }}
        />
      )}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

// ---------- trainer application status / form ----------
function TrainerApplicationBlock({ app, isMember, error, onSent }: {
  app: TrainerApplication | null; isMember: boolean; error: string | null; onSent: (r: Result) => void;
}) {
  const { t, lang } = useT();
  const [open, setOpen] = useSessionState("trainer.formOpen", false); // still open after visiting other pages
  const [editing, setEditing] = useState(false);
  const formOpen = open || !!error;

  // Approved but later demoted by an admin: nothing to offer here
  if (app?.status === "Approved") {
    if (isMember) return null;
    return <div className="notice good" id="trainer-application"><b>{t("app_title")}:</b> {t("app_approved_body")} <Link href="/trainer">{t("trainer_home_link")}</Link></div>;
  }

  if (app?.status === "Pending") {
    return (
      <div className="notice app-block" id="trainer-application">
        <div className="app-head"><b>{t("app_title")}</b><span className="pill st-pending">{t("app_status_Pending")}</span></div>
        <p className="small">{t("app_pending_body", { date: fmtDateTime(app.created_at, lang) })}</p>
        <p className="small muted">{app.specialization} · {t("f_experience")}: {app.experience_years} · {t("app_files")}: {app.certificates.length}</p>
        {/* still under review: the applicant can correct it and send it again */}
        {editing
          ? <TrainerApplyForm existing={app} onCancel={() => setEditing(false)} onDone={(r) => { setEditing(false); onSent(r); }} />
          : <button className="link" onClick={() => setEditing(true)}>{t("app_edit")}</button>}
      </div>
    );
  }
  if (!isMember) return null; // admins / trainers linked by hand

  return (
    <div className={`notice app-block ${app?.status === "Rejected" ? "bad" : ""}`} id="trainer-application">
      {app?.status === "Rejected" && (
        <>
          <div className="app-head"><b>{t("app_title")}</b><span className="pill st-suspended">{t("app_status_Rejected")}</span></div>
          <p className="small">{t("app_rejected_body")}{app.reject_reason ? ` ${t("app_reason", { reason: app.reject_reason })}` : ""}</p>
        </>
      )}
      {error && <div className="notice bad small" role="alert">{t("app_failed_after_register", { error })}</div>}
      {formOpen
        ? <TrainerApplyForm onDone={(r) => { setOpen(false); onSent(r); }} />
        : <button className="link" onClick={() => setOpen(true)}>{app?.status === "Rejected" ? t("app_reapply") : t("become_trainer")}</button>}
    </div>
  );
}
