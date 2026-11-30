"use client";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { dayKey, fmtDayShort, fmtKzt, fmtTime } from "@/lib/format";
import {
  analyticsSummaryCsv, attendanceCsv, attendanceRate, computeDashboardStats, fmtRate, LOW_ATTENDANCE,
} from "@/lib/stats";
import {
  MEMBERSHIP_PLANS,
  type AdminAnalytics as AdminAnalyticsData, type AttendanceRow, type Branch, type MemberRow,
  type SessionRow, type TrainerRating,
} from "@/lib/types";
import { useSessionState } from "@/lib/useSessionState";
import type { Key } from "@/lib/i18n";
import { Stars } from "./Rewards";
import { useT } from "./Providers";

type PeriodKey = "7" | "30" | "all";
type HourMode = "visits" | "classes";

export function downloadCsv(filename: string, csvContent: string) {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function AdminAnalytics({
  sessions,
  report,
  members,
  branches,
}: {
  sessions: SessionRow[];
  report: AttendanceRow[];
  members: MemberRow[];
  branches: Branch[];
}) {
  const { t, lang } = useT();
  const [period, setPeriod] = useSessionState<PeriodKey>("admin.analytics.period", "30");
  const [branchSel, setBranchSel] = useSessionState("admin.analytics.branch", "");
  const [hourMode, setHourMode] = useSessionState<HourMode>("admin.analytics.hourMode", "visits");
  const [analytics, setAnalytics] = useState<AdminAnalyticsData | null | undefined>(undefined);
  const [ratings, setRatings] = useState<TrainerRating[]>([]);

  const days = period === "all" ? null : Number(period);
  const branchId = branches.some((b) => String(b.branch_id) === branchSel) ? Number(branchSel) : null;

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.adminAnalytics({ days, branchId }).catch(() => null),
      api.trainerRatings().catch(() => [] as TrainerRating[]),
    ]).then(([a, r]) => {
      if (!alive) return;
      setAnalytics(a);
      setRatings(r);
    });
    return () => { alive = false; };
  }, [days, branchId]);

  const stats = useMemo(
    () => computeDashboardStats({ report, sessions, members, branches, ratings, days, branchId }),
    [report, sessions, members, branches, ratings, days, branchId],
  );

  const filteredReport = useMemo(() => {
    const cutoff = days ? Date.now() - days * 86400_000 : null;
    const branchName = branchId !== null ? branches.find((b) => b.branch_id === branchId)?.branch_name ?? null : null;
    return report.filter((r) =>
      (cutoff === null || new Date(r.start_time).getTime() >= cutoff) &&
      (branchName === null || r.branch_name === branchName),
    );
  }, [report, days, branchId, branches]);

  // Build hourly buckets 07..21 for the selected chart mode
  const effectiveHourMode: HourMode = hourMode === "visits" && analytics ? "visits" : "classes";
  const hourBars = useMemo(() => {
    if (effectiveHourMode === "visits" && analytics) {
      const map = new Map<number, number>();
      for (const h of analytics.visit_hours) map.set(h.hour, h.count);
      const hours = new Set<number>();
      for (let h = 7; h <= 21; h++) hours.add(h);
      for (const h of map.keys()) hours.add(h);
      return [...hours].sort((a, b) => a - b).map((h) => ({
        hour: h,
        label: `${String(h).padStart(2, "0")}`,
        value: map.get(h) ?? 0,
      }));
    }
    return stats.peakClassHours.map((b) => ({
      hour: b.hour,
      label: `${String(b.hour).padStart(2, "0")}`,
      value: b.booked,
    }));
  }, [effectiveHourMode, analytics, stats.peakClassHours]);

  const maxHourValue = Math.max(0, ...hourBars.map((b) => b.value));
  const peakHoursList = maxHourValue > 0 ? hourBars.filter((b) => b.value === maxHourValue).map((b) => `${b.label}:00`) : [];

  const todayStamp = dayKey(new Date().toISOString());
  const periodLabel = period === "7" ? t("an_period_7") : period === "30" ? t("an_period_30") : t("an_period_all");
  const branchLabel = branchId !== null
    ? branches.find((b) => b.branch_id === branchId)?.branch_name ?? t("filter_all_branches")
    : t("filter_all_branches");

  const mh = stats.memberHealth;
  const pct = (part: number, total: number) => (total > 0 ? Math.round((part * 100) / total) : 0);

  return (
    <div className="analytics">
      <div className="toolbar">
        <div className="filters" style={{ margin: 0 }}>
          <select value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} aria-label={t("an_period")}>
            <option value="7">{t("an_period_7")}</option>
            <option value="30">{t("an_period_30")}</option>
            <option value="all">{t("an_period_all")}</option>
          </select>
          <select value={branchSel} onChange={(e) => setBranchSel(e.target.value)} aria-label={t("f_branch")}>
            <option value="">{t("filter_all_branches")}</option>
            {branches.map((b) => <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>)}
          </select>
        </div>
        <div className="right">
          <button
            className="btn ghost"
            onClick={() => downloadCsv(`pulsegym-summary-${todayStamp}.csv`, analyticsSummaryCsv(stats, analytics ?? null, { period: periodLabel, branch: branchLabel }))}
          >
            {t("an_export_summary")}
          </button>
          <button
            className="btn"
            disabled={filteredReport.length === 0}
            onClick={() => downloadCsv(`pulsegym-attendance-${todayStamp}.csv`, attendanceCsv(filteredReport))}
          >
            {t("an_export_attendance")}
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <span className="small muted">{t("an_kpi_attendance")}</span>
          <b className="kpi-val">{fmtRate(stats.summary.attendanceRate)}</b>
          <span className="small muted">{t("an_kpi_attendance_sub", { attended: stats.summary.totalAttended, no_show: stats.summary.totalNoShow })}</span>
        </div>
        <div className="kpi-card">
          <span className="small muted">{t("an_kpi_fill")}</span>
          <b className="kpi-val">{fmtRate(stats.summary.fillRate)}</b>
          <span className="small muted">{t("an_kpi_fill_sub", { booked: stats.summary.totalBooked, cap: stats.summary.totalCapacity, n: stats.summary.sessionsCount })}</span>
        </div>
        <div className="kpi-card">
          <span className="small muted">{t("an_kpi_members")}</span>
          <b className="kpi-val">{mh.total}</b>
          <span className="small muted">{t("an_kpi_members_sub", { active: mh.active, soon: mh.expiringSoon })}</span>
        </div>
        {analytics !== null && (
          <>
            <div className="kpi-card">
              <span className="small muted">{t("an_kpi_visits")}</span>
              <b className="kpi-val">{analytics === undefined ? "…" : analytics.visits_total}</b>
              <span className="small muted">{analytics ? t("an_kpi_visits_sub", { now: analytics.visits_now }) : ""}</span>
            </div>
            <div className="kpi-card">
              <span className="small muted">{t("an_kpi_revenue")}</span>
              <b className="kpi-val">{analytics === undefined ? "…" : fmtKzt(analytics.revenue_kzt)}</b>
              <span className="small muted">{analytics ? t("an_kpi_revenue_sub", { n: analytics.renewals_count }) : ""}</span>
            </div>
          </>
        )}
      </div>

      {/* Peak hours chart */}
      <section className="analytics-card">
        <div className="analytics-head">
          <div>
            <h2>{t("an_peak_title")}</h2>
            <p className="small muted">
              {peakHoursList.length > 0
                ? t("an_peak_sub", { hours: peakHoursList.join(", "), max: maxHourValue })
                : t("an_no_data")}
            </p>
          </div>
          <div className="seg-toggle" role="group" aria-label={t("an_peak_title")}>
            {analytics !== null && (
              <button
                type="button"
                className={effectiveHourMode === "visits" ? "active" : ""}
                onClick={() => setHourMode("visits")}
              >
                {t("an_mode_visits")}
              </button>
            )}
            <button
              type="button"
              className={effectiveHourMode === "classes" ? "active" : ""}
              onClick={() => setHourMode("classes")}
            >
              {t("an_mode_classes")}
            </button>
          </div>
        </div>
        <div className="hour-chart" role="img" aria-label={t("an_peak_title")}>
          {hourBars.map((b) => {
            const hPct = maxHourValue > 0 ? Math.round((b.value * 100) / maxHourValue) : 0;
            const isPeak = maxHourValue > 0 && b.value === maxHourValue;
            return (
              <div key={b.hour} className="hour-col" title={`${b.label}:00 — ${b.value}`}>
                <span className="hour-val">{b.value > 0 ? b.value : ""}</span>
                <div className="hour-track">
                  <div className={`hour-fill ${isPeak ? "peak" : ""}`} style={{ height: `${b.value > 0 ? Math.max(hPct, 6) : 0}%` }} />
                </div>
                <span className="hour-lbl">{b.label}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Two-column row: Membership health & Revenue + Branch breakdown */}
      <div className="analytics-grid">
        <section className="analytics-card">
          <h2>{t("an_members_title")}</h2>
          {mh.total === 0 ? <p className="muted small">{t("an_no_data")}</p> : (
            <>
              <div className="stacked-bar" role="img" aria-label={t("an_members_title")}>
                {mh.active - mh.expiringSoon > 0 && (
                  <div className="seg-active" style={{ width: `${pct(mh.active - mh.expiringSoon, mh.total)}%` }} />
                )}
                {mh.expiringSoon > 0 && (
                  <div className="seg-warn" style={{ width: `${pct(mh.expiringSoon, mh.total)}%` }} />
                )}
                {mh.expired > 0 && (
                  <div className="seg-bad" style={{ width: `${pct(mh.expired, mh.total)}%` }} />
                )}
                {mh.suspended > 0 && (
                  <div className="seg-muted" style={{ width: `${pct(mh.suspended, mh.total)}%` }} />
                )}
              </div>
              <div className="legend-row small">
                <span><i className="dot seg-active" /> {t("st_Active")}: <b>{mh.active}</b> ({t("an_expiring_soon", { n: mh.expiringSoon })})</span>
                <span><i className="dot seg-bad" /> {t("st_Expired")}: <b>{mh.expired}</b></span>
                <span><i className="dot seg-muted" /> {t("st_Suspended")}: <b>{mh.suspended}</b></span>
              </div>
            </>
          )}

          {analytics && (
            <>
              <h3>{t("an_revenue_title")}</h3>
              <ul className="mini-list">
                {MEMBERSHIP_PLANS.map((plan) => {
                  const row = analytics.renewals_by_plan.find((p) => p.months === plan.months);
                  return (
                    <li key={plan.months}>
                      <span>{t(`renew_plan_${plan.months}` as Key)} <span className="small muted">({fmtKzt(plan.priceKzt)})</span></span>
                      <span><b>{row?.count ?? 0}</b> · {fmtKzt(row?.revenue_kzt ?? 0)}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>

        <section className="analytics-card">
          <h2>{t("an_branches_title")}</h2>
          {stats.byBranch.length === 0 && !analytics?.visits_by_branch.length ? (
            <p className="muted small">{t("an_no_data")}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead><tr>
                  <th>{t("f_branch")}</th>
                  <th>{t("tab_sessions")}</th>
                  <th>{t("an_col_fill")}</th>
                  <th>{t("col_rate")}</th>
                  {analytics && <th>{t("an_col_visits")}</th>}
                  {analytics && <th>{t("an_col_now")}</th>}
                </tr></thead>
                <tbody>
                  {branches
                    .filter((b) => branchId === null || b.branch_id === branchId)
                    .map((b) => {
                      const gs = stats.byBranch.find((x) => x.name === b.branch_name);
                      const vb = analytics?.visits_by_branch.find((x) => x.branch_id === b.branch_id);
                      return (
                        <tr key={b.branch_id}>
                          <td><b>{b.branch_name}</b></td>
                          <td>{gs?.sessions ?? 0}</td>
                          <td>{fmtRate(gs?.fill_rate ?? null)}</td>
                          <td className={gs?.attendance_rate !== null && gs?.attendance_rate !== undefined && gs.attendance_rate < LOW_ATTENDANCE ? "bad-text" : ""}>
                            <b>{fmtRate(gs?.attendance_rate ?? null)}</b>
                          </td>
                          {analytics && <td>{vb?.visits ?? 0}</td>}
                          {analytics && <td>{vb ? `${vb.present} / ${vb.capacity}` : "—"}</td>}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Class popularity */}
      <section className="analytics-card">
        <h2>{t("an_classes_title")}</h2>
        {stats.byClass.length === 0 ? <p className="muted small">{t("an_no_data")}</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>{t("f_class")}</th>
                <th>{t("tab_sessions")}</th>
                <th>{t("booked_col")}</th>
                <th>{t("an_col_fill")}</th>
                <th>{t("col_attended")}</th>
                <th>{t("col_no_show")}</th>
                <th>{t("col_rate")}</th>
              </tr></thead>
              <tbody>
                {stats.byClass.map((c) => (
                  <tr key={c.name}>
                    <td><b>{c.name}</b></td>
                    <td>{c.sessions}</td>
                    <td>{c.booked} / {c.capacity}</td>
                    <td>
                      <div className="inline-bar">
                        <div className="bar"><div style={{ width: `${Math.min(c.fill_rate ?? 0, 100)}%` }} className={(c.fill_rate ?? 0) >= 100 ? "full" : ""} /></div>
                        <span>{fmtRate(c.fill_rate)}</span>
                      </div>
                    </td>
                    <td>{c.attended}</td>
                    <td>{c.no_show}</td>
                    <td className={c.attendance_rate !== null && c.attendance_rate < LOW_ATTENDANCE ? "bad-text" : ""}>
                      <b>{fmtRate(c.attendance_rate)}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Trainer performance */}
      <section className="analytics-card">
        <h2>{t("an_trainers_title")}</h2>
        {stats.byTrainer.length === 0 ? <p className="muted small">{t("an_no_data")}</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr>
                <th>{t("f_trainer")}</th>
                <th>{t("tab_sessions")}</th>
                <th>{t("booked_col")}</th>
                <th>{t("an_col_fill")}</th>
                <th>{t("col_rate")}</th>
                <th>{t("an_col_rating")}</th>
              </tr></thead>
              <tbody>
                {stats.byTrainer.map((trRow) => (
                  <tr key={trRow.name}>
                    <td><b>{trRow.name}</b></td>
                    <td>{trRow.sessions}</td>
                    <td>{trRow.booked} / {trRow.capacity}</td>
                    <td>{fmtRate(trRow.fill_rate)}</td>
                    <td className={trRow.attendance_rate !== null && trRow.attendance_rate < LOW_ATTENDANCE ? "bad-text" : ""}>
                      <b>{fmtRate(trRow.attendance_rate)}</b>
                    </td>
                    <td>
                      {trRow.avg_rating !== null
                        ? <Stars value={trRow.avg_rating} count={trRow.reviews_count} />
                        : <span className="muted">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Low attendance alert */}
      {stats.lowAttendanceSessions.length > 0 && (
        <section className="analytics-card">
          <h2>{t("an_low_title", { pct: LOW_ATTENDANCE })}</h2>
          <ul className="list">
            {stats.lowAttendanceSessions.map((r) => {
              const rate = attendanceRate(r.attended, r.no_show);
              return (
                <li key={r.session_id} className="row-item">
                  <div>
                    <b>{r.class_name}</b> <span className="muted">· {r.trainer_name}</span>
                    <div className="small muted">{fmtDayShort(r.start_time, lang)}, {fmtTime(r.start_time)} · {r.branch_name}</div>
                  </div>
                  <div className="right">
                    <span className="small muted">{r.attended} / {r.attended + r.no_show}</span>
                    <span className="pill st-suspended">{fmtRate(rate)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
