"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { useAuth, useT } from "@/components/Providers";
import Toast, { type ToastMsg } from "@/components/Toast";
import Modal from "@/components/Modal";
import { dayKey, fmtDate, fmtDayLong, fmtDayShort, fmtTime, FREE_CANCEL_MS } from "@/lib/format";
import { type Branch, type BuddyInvite, type MembershipFreeze, type SessionRow, type TrainerRating, type WaitlistEntry } from "@/lib/types";
import { Stars } from "@/components/Rewards";
import { useSessionState } from "@/lib/useSessionState";
import { ClubNowWidget } from "@/components/ClubNow";
import { BuddyBanner } from "@/components/Buddy";

type Alt = { session: SessionRow; options: SessionRow[]; reason: string };

export default function SchedulePage() {
  const { me, loading: authLoading } = useAuth();
  const { t, tr, lang } = useT();
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [booked, setBooked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastMsg>(null);
  const [alt, setAlt] = useState<Alt | null>(null);
  const [confirmBook, setConfirmBook] = useState<SessionRow | null>(null);
  // remembered while the user visits other pages (bug 19)
  const [branchSel, setBranch] = useSessionState("classes.branch", "all");
  const [clsSel, setCls] = useSessionState("classes.class", "all");
  const [daySel, setDay] = useSessionState("classes.day", "all");
  const [appPending, setAppPending] = useState(false);
  // trainer ratings, queue lengths, own queue entries (empty without the migrations)
  const [ratings, setRatings] = useState<Map<number, TrainerRating>>(new Map());
  const [queueCounts, setQueueCounts] = useState<Record<number, number>>({});
  const [myQueue, setMyQueue] = useState<Map<number, WaitlistEntry>>(new Map());
  const [leaving, setLeaving] = useState<SessionRow | null>(null);
  // "going with a friend": my confirmed booking per class (for "+ friend") and open invitations to me
  const [myBookingOf, setMyBookingOf] = useState<Map<number, number>>(new Map());
  const [invitesToMe, setInvitesToMe] = useState<BuddyInvite[]>([]);
  // membership freeze: current or planned (null without migration_membership_freeze.sql)
  const [freeze, setFreeze] = useState<MembershipFreeze | null>(null);

  useEffect(() => {
    if (me?.role !== "Member") { setAppPending(false); return; }
    api.myTrainerApplication().then((a) => setAppPending(a?.status === "Pending")).catch(() => {});
  }, [me]);

  const load = useCallback(async () => {
    // invitations first: reading them frees holds that ran out, so the free places below are fresh
    const bd = me ? await api.myBuddyInvites().catch(() => [] as BuddyInvite[]) : [];
    const [s, b, mine, rt, qc, mq] = await Promise.all([
      api.listSessions(), api.listBranches(), me ? api.myBookings(me.member_id) : Promise.resolve([]),
      api.trainerRatings().catch(() => []), api.waitlistCounts().catch(() => ({})), me ? api.myWaitlist().catch(() => []) : Promise.resolve([]),
    ]);
    setInvitesToMe(bd.filter((i) => i.direction === "received" && i.status === "Pending"));
    setMyBookingOf(new Map(mine.filter((x) => x.booking_status === "Confirmed").map((x) => [x.session_id, x.booking_id])));
    const bookedSet = new Set(mine.filter((x) => x.booking_status !== "Cancelled").map((x) => x.session_id));
    setSessions(s); setBranches(b); setBooked(bookedSet); setLoading(false);
    setRatings(new Map(rt.map((r) => [r.trainer_id, r])));
    setQueueCounts(qc);
    setMyQueue(new Map(mq.filter((e) => e.status === "Waiting").map((e) => [e.session_id, e])));
    setFreeze(me ? (await api.myFreeze().catch(() => null))?.current ?? null : null);
    return { s, bookedSet };
  }, [me]);

  // "Tell me when a place is free": subscribe to a full class. When someone cancels,
  // every subscriber gets a notification in the bell and books it themselves (nobody is booked automatically).
  async function joinQueue(session: SessionRow) {
    setBusy(session.session_id);
    const r = await api.joinWaitlist(session.session_id);
    setBusy(null);
    setAlt(null);
    setToast({ ok: r.ok, text: r.ok ? t("wl_joined") : tr(r) });
    load();
  }

  async function leaveQueue(session: SessionRow) {
    setLeaving(null);
    const r = await api.leaveWaitlist(session.session_id);
    setToast({ ok: r.ok, text: tr(r) });
    load();
  }

  // a subscription is possible until the class starts
  const queueOpen = (s: SessionRow) => new Date(s.start_time).getTime() > Date.now();

  useEffect(() => { if (!authLoading) load(); }, [authLoading, load]);

  const classNames = useMemo(() => Array.from(new Set(sessions.map((s) => s.class_name))).sort(), [sessions]);
  const days = useMemo(() => Array.from(new Set(sessions.map((s) => dayKey(s.start_time)))), [sessions]);
  // a remembered choice that no longer exists (e.g. that day has passed) falls back to "all"
  const branch = branchSel === "all" || branches.some((b) => String(b.branch_id) === branchSel) ? branchSel : "all";
  const cls = clsSel === "all" || classNames.includes(clsSel) ? clsSel : "all";
  const day = daySel === "all" || days.includes(daySel) ? daySel : "all";
  const shown = sessions.filter((s) =>
    (branch === "all" || String(s.branch_id) === branch) && (cls === "all" || s.class_name === cls) && (day === "all" || dayKey(s.start_time) === day));
  const groups = useMemo(() => {
    const m = new Map<string, SessionRow[]>();
    shown.forEach((s) => { const k = dayKey(s.start_time); m.set(k, [...(m.get(k) ?? []), s]); });
    return Array.from(m.entries());
  }, [shown]);

  // Less than 3 hours before the start a booking can't be cancelled for free,
  // so the member confirms first (protects against a misclick).
  function requestBook(session: SessionRow) {
    if (new Date(session.start_time).getTime() - Date.now() < FREE_CANCEL_MS) {
      setAlt(null);
      setConfirmBook(session);
      return;
    }
    book(session);
  }

  async function book(session: SessionRow) {
    setConfirmBook(null);
    setBusy(session.session_id);
    const r = await api.book(session.session_id);
    const { s, bookedSet } = await load();
    setBusy(null);
    // FR-03: on "full" or "already booked", offer up to 3 other times of the same class
    if (r.code === "class_full" || r.code === "already_booked") {
      const options = s.filter((x) => x.class_id === session.class_id && x.session_id !== session.session_id
        && x.capacity - x.spots_taken > 0 && !bookedSet.has(x.session_id)).slice(0, 3);
      // fresh numbers for the waitlist offer in the dialog
      setAlt({ session: s.find((x) => x.session_id === session.session_id) ?? session, options, reason: tr(r) });
      return;
    }
    setAlt(null);
    setToast({ ok: r.ok, text: tr(r) });
  }

  const blocked = me && me.effective_status !== "Active";
  // classes on frozen days can't be booked (the database refuses them too)
  const frozenDay = (s: SessionRow) => !!freeze && freeze.start_date <= dayKey(s.start_time) && dayKey(s.start_time) <= freeze.end_date;
  // staff accounts (Admin, Receptionist) run the gym; they don't book classes
  const staff = me?.role === "Admin" || me?.role === "Receptionist";

  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <p className="hero-kicker">{t("hero_kicker")}</p>
          <h1><HeroTitle text={t("hero_title")} /></h1>
          <p className="hero-sub">{t("hero_sub")}</p>
          <a href="#schedule" className="btn hero-cta">
            {t("hero_cta")}
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 10h12M11 5l5 5-5 5" /></svg>
          </a>
          {!loading && (
            <dl className="hero-stats">
              <div><dt>{t("hero_stat_classes")}</dt><dd>{sessions.length}</dd></div>
              <div><dt>{t("hero_stat_types")}</dt><dd>{classNames.length}</dd></div>
              <div><dt>{t("hero_stat_branches")}</dt><dd>{branches.length}</dd></div>
            </dl>
          )}
        </div>
        {/* decoration only (diagonal stripes from the design references) */}
        <div className="hero-art" aria-hidden="true">
          <span className="stripe s1" /><span className="stripe s2" /><span className="stripe s3" /><span className="stripe s4" />
          <svg className="hero-pulse" viewBox="0 0 64 64"><path d="M4 34h16l3.5-7 4.5 13 5-25 4.5 30 3.5-11H60" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
      </section>

      {blocked && (
        <div className="notice bad">
          {t("membership_blocked", { status: t(`st_${me.effective_status}`) })}
          {me.effective_status === "Expired" && ` (${fmtDate(me.membership_expiry, lang)})`}
        </div>
      )}
      {freeze && !blocked && (
        <div className="notice freeze-notice">
          ❄ {freeze.active
            ? t("freeze_home_active", { date: fmtDate(freeze.end_date, lang) })
            : t("freeze_home_planned", { from: fmtDate(freeze.start_date, lang), to: fmtDate(freeze.end_date, lang) })}{" "}
          <Link href="/profile#membership-freeze">{t("freeze_home_link")}</Link>
        </div>
      )}
      {!me && !authLoading && <div className="notice"><Link href="/login">{t("notice_login_to_book")}</Link></div>}
      {staff && <div className="notice">{t("staff_home_note")}</div>}
      {me?.role === "Trainer" && (
        <div className="notice good">{t("trainer_home_note")} <Link href="/trainer">{t("trainer_home_link")}</Link></div>
      )}
      {appPending && (
        <div className="notice">{t("app_pending_home")} <Link href="/profile#trainer-application">{t("app_view")}</Link></div>
      )}

      {!staff && <BuddyBanner invites={invitesToMe} />}

      <ClubNowWidget />

      <div className="filters" id="schedule">
        <select value={branch} onChange={(e) => setBranch(e.target.value)} aria-label={t("f_branch")}>
          <option value="all">{t("filter_all_branches")}</option>
          {branches.map((b) => <option key={b.branch_id} value={b.branch_id}>{b.branch_name}</option>)}
        </select>
        <select value={cls} onChange={(e) => setCls(e.target.value)} aria-label={t("f_class")}>
          <option value="all">{t("filter_all_classes")}</option>
          {classNames.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={day} onChange={(e) => setDay(e.target.value)} aria-label={t("f_date")}>
          <option value="all">{t("filter_any_day")}</option>
          {days.map((d) => <option key={d} value={d}>{fmtDayShort(sessions.find((s) => dayKey(s.start_time) === d)!.start_time, lang)}</option>)}
        </select>
      </div>

      {loading ? <p className="muted">{t("loading")}</p> : groups.length === 0 ? <p className="muted">{t("no_classes")}</p> : groups.map(([k, list]) => (
        <section key={k} className="day">
          <h2 className="cap">{fmtDayLong(list[0].start_time, lang)}</h2>
          <div className="grid">
            {list.map((s) => {
              const left = s.capacity - s.spots_taken;
              const full = left <= 0;
              const mine = booked.has(s.session_id);
              return (
                <article key={s.session_id} className="card" data-session={s.session_id}>
                  <div className="card-top">
                    <h3>{s.class_name}</h3>
                    <span className="time">{fmtTime(s.start_time)}–{fmtTime(s.end_time)}</span>
                  </div>
                  <p className="muted small">{s.description}</p>
                  <p className="small">
                    {t("with_trainer", { name: s.trainer_name })}
                    {ratings.get(s.trainer_id) && <> · <Stars value={ratings.get(s.trainer_id)!.avg_rating} count={ratings.get(s.trainer_id)!.reviews_count} /></>}
                  </p>
                  <p className="small muted">{s.branch_name} · {s.room_name} · {t("minutes", { n: s.duration_min })}</p>
                  <div className="bar"><div style={{ width: `${Math.min(100, (s.spots_taken / s.capacity) * 100)}%` }} className={full ? "full" : ""} /></div>
                  <div className="card-bottom">
                    <span className={`small ${full ? "bad-text" : left <= 3 ? "warn-text" : "muted"}`}>
                      {full ? t("full") : t("spots_left", { left, cap: s.capacity })}
                      {full && queueCounts[s.session_id] ? <span className="muted"> · {t("wl_count", { n: queueCounts[s.session_id] })}</span> : null}
                    </span>
                    {mine ? (
                      <button className="btn done" disabled>{t("booked_mark")}</button>
                    ) : !me ? (
                      <Link className="btn" href="/login">{t("login_to_book_btn")}</Link>
                    ) : frozenDay(s) ? (
                      <button className="btn ghost frozen-btn" disabled title={t("code_membership_frozen")}>❄ {t("frozen_mark")}</button>
                    ) : myQueue.has(s.session_id) && full ? (
                      <button className="btn ghost waiting" onClick={() => setLeaving(s)}>🔔 {t("wl_subscribed")}</button>
                    ) : full && !blocked && !staff && queueOpen(s) ? (
                      // instead of "Book": subscribe and get a notification when a place frees up
                      <button className="btn ghost" disabled={busy === s.session_id} onClick={() => joinQueue(s)}>
                        {busy === s.session_id ? t("booking_in_progress") : `🔔 ${t("wl_join")}`}
                      </button>
                    ) : (
                      // a full class stays clickable: the system rejects it and offers alternatives (FR-01, FR-03)
                      <button className={`btn ${full ? "ghost" : ""}`} disabled={!!blocked || staff || busy === s.session_id} onClick={() => requestBook(s)}>
                        {busy === s.session_id ? t("booking_in_progress") : full ? t("full") : t("book")}
                      </button>
                    )}
                  </div>
                  {/* subscribed and a place is free now: book it before someone else does */}
                  {myQueue.has(s.session_id) && !full && !mine && <div className="small good-text">🔔 {t("wl_place_free_now")}</div>}
                  {/* "going with a friend": hold a place for a friend in a class I booked */}
                  {mine && myBookingOf.has(s.session_id) && !full && (
                    <Link className="small link-like buddy-card-link" href={`/profile?invite=${myBookingOf.get(s.session_id)}`}>👥 {t("buddy_card_link")}</Link>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      ))}

      {confirmBook && (
        <Modal title={t("late_book_title")} onClose={() => setConfirmBook(null)} actions={<>
          <button className="btn ghost" onClick={() => setConfirmBook(null)}>{t("late_book_no")}</button>
          <button className="btn" onClick={() => book(confirmBook)}>{t("late_book_yes")}</button>
        </>}>
          <p>{t("late_book_body")}</p>
          <p className="small muted">{confirmBook.class_name} · {fmtDayShort(confirmBook.start_time, lang)}, {fmtTime(confirmBook.start_time)}</p>
        </Modal>
      )}

      {alt && (
        <Modal title={alt.reason} onClose={() => setAlt(null)} actions={<button className="btn ghost" onClick={() => setAlt(null)}>{t("close")}</button>}>
          {me && !staff && !blocked && queueOpen(alt.session) && !booked.has(alt.session.session_id) && alt.session.capacity - alt.session.spots_taken <= 0 && (
            <div className="notice wl-offer">
              <b>{t("wl_offer_title")}</b>
              <p className="small">{t("wl_offer_body")}</p>
              <button className="btn" disabled={busy === alt.session.session_id} onClick={() => joinQueue(alt.session)}>
                {t("wl_join")}{queueCounts[alt.session.session_id] ? ` · ${t("wl_count", { n: queueCounts[alt.session.session_id] })}` : ""}
              </button>
            </div>
          )}
          <p className="muted"><b>{t("alt_title", { class: alt.session.class_name })}</b></p>
          {alt.options.length === 0 ? (
            <p className="muted">{t("alt_none", { class: alt.session.class_name })}</p>
          ) : (
            <>
              <p className="small muted">{t("alt_hint")}</p>
              <ul className="list">
                {alt.options.map((o) => (
                  <li key={o.session_id} className="row-item alt-item">
                    <div>
                      <b>{fmtDayShort(o.start_time, lang)}, {fmtTime(o.start_time)}–{fmtTime(o.end_time)}</b>
                      <div className="small muted">{o.trainer_name} · {o.branch_name}, {o.room_name} · {t("spots_left", { left: o.capacity - o.spots_taken, cap: o.capacity })}</div>
                    </div>
                    <button className="btn" disabled={busy === o.session_id} onClick={() => requestBook(o)}>{t("book")}</button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Modal>
      )}
      {leaving && (
        <Modal title={t("wl_leave_title")} onClose={() => setLeaving(null)} actions={<>
          <button className="btn ghost" onClick={() => setLeaving(null)}>{t("wl_stay")}</button>
          <button className="btn danger" onClick={() => leaveQueue(leaving)}>{t("wl_leave")}</button>
        </>}>
          <p>{t("wl_leave_body")}</p>
          <p className="small muted">{leaving.class_name} · {fmtDayShort(leaving.start_time, lang)}, {fmtTime(leaving.start_time)}</p>
        </Modal>
      )}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}

/** Hero heading with the last word in the brand colour (presentation only). */
function HeroTitle({ text }: { text: string }) {
  const i = text.trimEnd().lastIndexOf(" ");
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)} <span className="accent">{text.slice(i + 1)}</span></>;
}
