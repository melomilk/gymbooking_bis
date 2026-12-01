"use client";
// Membership freeze ("заморозка абонемента"): the bar on My Profile + the freeze dialog.
// Rules live in the database (migration_membership_freeze.sql) and in demoApi.ts;
// the dialog only previews them. Hidden when the migration is not applied (myFreeze() = null).
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/components/Providers";
import Modal from "@/components/Modal";
import { addDaysYmd, dayKey, daysBetweenYmd, fmtDate } from "@/lib/format";
import { FREEZE_DAY_OPTIONS, FREEZE_MAX_START_AHEAD_DAYS, type FreezeDays, type FreezeInfo, type Me, type Result } from "@/lib/types";

const todayYmd = () => dayKey(new Date().toISOString());

/** Error text: two codes carry a number that the plain translation can't show. */
function useFreezeError() {
  const { t, tr } = useT();
  return (r: Result) =>
    r.code === "freeze_has_bookings" ? t("freeze_err_bookings", { n: r.count ?? 1 })
      : r.code === "freeze_limit_reached" ? t("freeze_err_limit", { n: r.days_left ?? 0 })
        : tr(r);
}

export function MembershipFreezeBar({ me, onChanged }: { me: Me; onChanged: (r: Result) => Promise<void> | void }) {
  const { t, lang } = useT();
  const errText = useFreezeError();
  const [info, setInfo] = useState<FreezeInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setInfo(await api.myFreeze().catch(() => null));
  }, []);
  useEffect(() => { load(); }, [load, me.membership_expiry]);

  if (!info || (me.role !== "Member" && me.role !== "Trainer")) return null;

  const cur = info.current;
  const left = Math.max(info.max_days - info.used_days, 0);
  const canFreeze = me.effective_status === "Active" && left >= FREEZE_DAY_OPTIONS[0];
  const today = todayYmd();
  // unused days that come back on "end early" (the whole freeze if it has not started)
  const backDays = cur ? (cur.start_date >= today ? daysBetweenYmd(cur.start_date, cur.end_date) + 1 : daysBetweenYmd(today, cur.end_date) + 1) : 0;

  async function endFreeze() {
    setBusy(true);
    const r = await api.unfreezeMembership();
    setBusy(false);
    if (!r.ok) { setError(errText(r)); return; }
    setConfirmEnd(false);
    setError(null);
    await load();
    await onChanged(r);
  }

  return (
    <>
      <div className={`renew-bar freeze-bar ${cur?.active ? "frozen" : ""}`} id="membership-freeze">
        <div>
          <b>
            {cur
              ? cur.active ? `❄ ${t("freeze_active_title", { date: fmtDate(cur.end_date, lang) })}` : t("freeze_planned_title")
              : t("freeze_title")}
          </b>
          <p className="small muted">
            {cur
              ? cur.active
                ? t("freeze_active_hint")
                : t("freeze_planned_hint", { from: fmtDate(cur.start_date, lang), to: fmtDate(cur.end_date, lang) })
              : me.effective_status !== "Active"
                ? t("freeze_need_active")
                : t("freeze_hint", { max: info.max_days, left })}
          </p>
        </div>
        {cur ? (
          <button className="btn ghost" onClick={() => { setError(null); setConfirmEnd(true); }}>
            {cur.active ? t("freeze_end_btn") : t("freeze_cancel_btn")}
          </button>
        ) : (
          <button className="btn" disabled={!canFreeze} onClick={() => setOpen(true)}>❄ {t("freeze_btn")}</button>
        )}
      </div>

      {open && (
        <FreezeModal
          me={me}
          left={left}
          onClose={() => setOpen(false)}
          onDone={async (r) => { setOpen(false); await load(); await onChanged(r); }}
        />
      )}

      {confirmEnd && cur && (
        <Modal
          title={cur.active ? t("freeze_end_title") : t("freeze_cancel_title")}
          onClose={() => !busy && setConfirmEnd(false)}
          actions={<>
            <button className="btn ghost" disabled={busy} onClick={() => setConfirmEnd(false)}>{t("discard")}</button>
            <button className="btn" disabled={busy} onClick={endFreeze}>{cur.active ? t("freeze_end_btn") : t("freeze_cancel_btn")}</button>
          </>}
        >
          <p>{t("freeze_end_body", { n: backDays, date: fmtDate(addDaysYmd(me.membership_expiry, -backDays), lang) })}</p>
          {error && <div className="notice bad small" role="alert">{error}</div>}
        </Modal>
      )}
    </>
  );
}

function FreezeModal({ me, left, onClose, onDone }: {
  me: Me; left: number; onClose: () => void; onDone: (r: Result) => Promise<void>;
}) {
  const { t, lang } = useT();
  const errText = useFreezeError();
  const today = todayYmd();
  const lastStart = [addDaysYmd(today, FREEZE_MAX_START_AHEAD_DAYS), me.membership_expiry].sort()[0];
  const firstOk = FREEZE_DAY_OPTIONS.find((d) => d <= left) ?? FREEZE_DAY_OPTIONS[0];
  const [days, setDays] = useState<FreezeDays>(firstOk);
  const [start, setStart] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const end = addDaysYmd(start, days - 1);
  const newExpiry = addDaysYmd(me.membership_expiry, days);
  const startOk = /^\d{4}-\d{2}-\d{2}$/.test(start) && start >= today && start <= lastStart;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!startOk) { setError(t("code_invalid_freeze_start")); return; }
    setBusy(true);
    const r = await api.freezeMembership(start, days);
    setBusy(false);
    if (!r.ok) { setError(errText(r)); return; }
    await onDone(r);
  }

  return (
    <Modal title={t("freeze_modal_title")} onClose={busy ? () => {} : onClose}>
      <form className="form renew-form" noValidate onSubmit={submit}>
        <div className="role-pick">
          <span className="small muted">{t("freeze_choose_days")}</span>
          <div className="plan-options" role="radiogroup" aria-label={t("freeze_choose_days")}>
            {FREEZE_DAY_OPTIONS.map((d) => (
              <label key={d} className={`role-option plan-option ${days === d ? "active" : ""} ${d > left ? "disabled" : ""}`}>
                <input type="radio" name="freeze_days" value={d} checked={days === d} disabled={d > left}
                  onChange={() => { setDays(d); setError(null); }} />
                <b>{t("freeze_days_n", { n: d })}</b>
              </label>
            ))}
          </div>
          <span className="small muted">{t("freeze_left_year", { left })}</span>
        </div>

        <label>
          {t("freeze_start_label")}
          <input type="date" value={start} min={today} max={lastStart}
            onChange={(e) => { setStart(e.target.value); setError(null); }} />
        </label>

        {startOk && (
          <div className="renew-preview small">
            {t("freeze_preview", { from: fmtDate(start, lang), to: fmtDate(end, lang), date: fmtDate(newExpiry, lang) })}
          </div>
        )}
        <p className="small muted">{t("freeze_rules_note")}</p>

        {error && <div className="notice bad small" role="alert">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>{t("discard")}</button>
          <button type="submit" className="btn" disabled={busy}>{busy ? t("freeze_saving") : `❄ ${t("freeze_confirm_btn")}`}</button>
        </div>
      </form>
    </Modal>
  );
}
