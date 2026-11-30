// Attendance maths and admin analytics shared by the admin dashboard and reports.
// Cancelled bookings don't count: the member released the place in time.
import type { AdminAnalytics, AttendanceRow, Branch, MemberRow, SessionRow, TrainerRating } from "./types";

const ALMATY_OFFSET_MS = 5 * 3600_000;
const DAY_MS = 86400_000;

/** Attendance rate in %, or null when there is nothing to measure yet. */
export function attendanceRate(attended: number, noShow: number): number | null {
  const total = attended + noShow;
  return total === 0 ? null : Math.round((attended * 100) / total);
}

/** Class fill rate in %, or null when capacity is zero. */
export function fillRate(booked: number, capacity: number): number | null {
  return capacity <= 0 ? null : Math.round((booked * 100) / capacity);
}

/** "85%" or "—" when there is no data. */
export const fmtRate = (rate: number | null) => (rate === null ? "—" : `${rate}%`);

/** Below this rate a session is highlighted in the admin report. */
export const LOW_ATTENDANCE = 70;

export type GroupStats = {
  name: string;
  sessions: number;
  capacity: number;
  booked: number;
  attended: number;
  no_show: number;
  fill_rate: number | null;
  attendance_rate: number | null;
};

export type TrainerStats = GroupStats & {
  avg_rating: number | null;
  reviews_count: number;
};

export type HourBucket = {
  hour: number;
  label: string;
  sessions: number;
  booked: number;
};

export type MemberHealth = {
  total: number;
  active: number;
  expiringSoon: number;
  expired: number;
  suspended: number;
};

export type DashboardStats = {
  summary: {
    sessionsCount: number;
    finishedCount: number;
    totalCapacity: number;
    totalBooked: number;
    totalAttended: number;
    totalNoShow: number;
    attendanceRate: number | null;
    fillRate: number | null;
  };
  byClass: GroupStats[];
  byBranch: GroupStats[];
  byTrainer: TrainerStats[];
  peakClassHours: HourBucket[];
  lowAttendanceSessions: AttendanceRow[];
  memberHealth: MemberHealth;
};

function almatyHour(iso: string): number {
  return new Date(new Date(iso).getTime() + ALMATY_OFFSET_MS).getUTCHours();
}

function almatyYmd(ms: number): string {
  return new Date(ms + ALMATY_OFFSET_MS).toISOString().slice(0, 10);
}

type Accum = { sessions: number; capacity: number; booked: number; attended: number; no_show: number };

function finalizeGroup(name: string, a: Accum): GroupStats {
  return {
    name,
    sessions: a.sessions,
    capacity: a.capacity,
    booked: a.booked,
    attended: a.attended,
    no_show: a.no_show,
    fill_rate: fillRate(a.booked, a.capacity),
    attendance_rate: attendanceRate(a.attended, a.no_show),
  };
}

/** Computes KPIs, breakdowns by class/branch/trainer, peak hours, and member health. */
export function computeDashboardStats(input: {
  report: AttendanceRow[];
  sessions: SessionRow[];
  members: MemberRow[];
  branches: Branch[];
  ratings: TrainerRating[];
  days: number | null;
  branchId: number | null;
  nowMs?: number;
}): DashboardStats {
  const nowMs = input.nowMs ?? Date.now();
  const cutoff = input.days && input.days > 0 ? nowMs - input.days * DAY_MS : null;
  const branchName = input.branchId !== null
    ? input.branches.find((b) => b.branch_id === input.branchId)?.branch_name ?? null
    : null;

  const inPeriod = (iso: string) => cutoff === null || new Date(iso).getTime() >= cutoff;

  const report = input.report.filter(
    (r) => inPeriod(r.start_time) && (branchName === null || r.branch_name === branchName),
  );
  const sessions = input.sessions.filter(
    (s) => !s.cancelled_at && inPeriod(s.start_time) && (input.branchId === null || s.branch_id === input.branchId),
  );

  // Merge finished attendance (attended/no_show) with all non-cancelled sessions (booked/capacity)
  const reportById = new Map<number, AttendanceRow>();
  for (const r of report) reportById.set(r.session_id, r);

  const classMap = new Map<string, Accum>();
  const branchMap = new Map<string, Accum>();
  const trainerMap = new Map<string, Accum>();

  const bump = (map: Map<string, Accum>, key: string, cap: number, booked: number, attended: number, noShow: number) => {
    const cur = map.get(key) ?? { sessions: 0, capacity: 0, booked: 0, attended: 0, no_show: 0 };
    cur.sessions += 1;
    cur.capacity += cap;
    cur.booked += booked;
    cur.attended += attended;
    cur.no_show += noShow;
    map.set(key, cur);
  };

  let totalCapacity = 0;
  let totalBooked = 0;
  let totalAttended = 0;
  let totalNoShow = 0;
  let finishedCount = 0;

  const seenSessionIds = new Set<number>();
  for (const s of sessions) {
    seenSessionIds.add(s.session_id);
    const rep = reportById.get(s.session_id);
    const booked = rep ? rep.booked : s.spots_taken;
    const attended = rep ? rep.attended : 0;
    const noShow = rep ? rep.no_show : 0;
    if (rep) finishedCount += 1;
    totalCapacity += s.capacity;
    totalBooked += booked;
    totalAttended += attended;
    totalNoShow += noShow;
    bump(classMap, s.class_name, s.capacity, booked, attended, noShow);
    bump(branchMap, s.branch_name, s.capacity, booked, attended, noShow);
    bump(trainerMap, s.trainer_name, s.capacity, booked, attended, noShow);
  }
  // Include any report row whose session wasn't in `sessions` (safety)
  for (const r of report) {
    if (seenSessionIds.has(r.session_id)) continue;
    finishedCount += 1;
    totalCapacity += r.capacity;
    totalBooked += r.booked;
    totalAttended += r.attended;
    totalNoShow += r.no_show;
    bump(classMap, r.class_name, r.capacity, r.booked, r.attended, r.no_show);
    bump(branchMap, r.branch_name, r.capacity, r.booked, r.attended, r.no_show);
    bump(trainerMap, r.trainer_name, r.capacity, r.booked, r.attended, r.no_show);
  }

  const byOrder = (a: GroupStats, b: GroupStats) => b.booked - a.booked || a.name.localeCompare(b.name);
  const byClass = [...classMap.entries()].map(([k, v]) => finalizeGroup(k, v)).sort(byOrder);
  const byBranch = [...branchMap.entries()].map(([k, v]) => finalizeGroup(k, v)).sort(byOrder);

  const ratingByTrainer = new Map<string, TrainerRating>();
  for (const r of input.ratings) ratingByTrainer.set(r.trainer_name, r);
  const byTrainer: TrainerStats[] = [...trainerMap.entries()]
    .map(([k, v]) => {
      const rat = ratingByTrainer.get(k);
      return {
        ...finalizeGroup(k, v),
        avg_rating: rat ? Number(rat.avg_rating) : null,
        reviews_count: rat ? rat.reviews_count : 0,
      };
    })
    .sort(byOrder);

  // Peak hours from non-cancelled sessions (Almaty UTC+5)
  const hourBuckets = new Map<number, { sessions: number; booked: number }>();
  for (let h = 7; h <= 21; h++) hourBuckets.set(h, { sessions: 0, booked: 0 });
  for (const s of sessions) {
    const h = almatyHour(s.start_time);
    const rep = reportById.get(s.session_id);
    const cur = hourBuckets.get(h) ?? { sessions: 0, booked: 0 };
    cur.sessions += 1;
    cur.booked += rep ? rep.booked : s.spots_taken;
    hourBuckets.set(h, cur);
  }
  const peakClassHours: HourBucket[] = [...hourBuckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, v]) => ({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      sessions: v.sessions,
      booked: v.booked,
    }));

  const lowAttendanceSessions = report
    .filter((r) => {
      const rate = attendanceRate(r.attended, r.no_show);
      return rate !== null && rate < LOW_ATTENDANCE;
    })
    .sort((a, b) => {
      const ra = attendanceRate(a.attended, a.no_show) ?? 100;
      const rb = attendanceRate(b.attended, b.no_show) ?? 100;
      return ra - rb || b.start_time.localeCompare(a.start_time);
    })
    .slice(0, 10);

  // Member health (non-staff accounts)
  const today = almatyYmd(nowMs);
  const soon = almatyYmd(nowMs + 7 * DAY_MS);
  const memberHealth: MemberHealth = { total: 0, active: 0, expiringSoon: 0, expired: 0, suspended: 0 };
  for (const m of input.members) {
    if (m.role === "Admin" || m.role === "Receptionist") continue;
    memberHealth.total += 1;
    if (m.membership_status === "Suspended") {
      memberHealth.suspended += 1;
    } else if (m.membership_expiry < today) {
      memberHealth.expired += 1;
    } else {
      memberHealth.active += 1;
      if (m.membership_expiry <= soon) memberHealth.expiringSoon += 1;
    }
  }

  return {
    summary: {
      sessionsCount: sessions.length,
      finishedCount,
      totalCapacity,
      totalBooked,
      totalAttended,
      totalNoShow,
      attendanceRate: attendanceRate(totalAttended, totalNoShow),
      fillRate: fillRate(totalBooked, totalCapacity),
    },
    byClass,
    byBranch,
    byTrainer,
    peakClassHours,
    lowAttendanceSessions,
    memberHealth,
  };
}

/** Escapes a single CSV cell safely (prevents formula injection and quotes special chars). */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Serializes headers + rows into a UTF-8 BOM CSV string for Excel compatibility. */
export function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(csvCell).join(","),
    ...rows.map((r) => r.map(csvCell).join(",")),
  ];
  return "\uFEFF" + lines.join("\r\n");
}

/** Formats finished attendance rows as a downloadable CSV report. */
export function attendanceCsv(rows: AttendanceRow[]): string {
  const headers = [
    "Session ID", "Date (Almaty)", "Time (Almaty)", "Class", "Trainer", "Branch",
    "Booked", "Capacity", "Fill %", "Attended", "No-show", "Attendance %",
  ];
  const data = rows.map((r) => {
    const startMs = new Date(r.start_time).getTime() + ALMATY_OFFSET_MS;
    const d = new Date(startMs).toISOString();
    return [
      r.session_id,
      d.slice(0, 10),
      d.slice(11, 16),
      r.class_name,
      r.trainer_name,
      r.branch_name,
      r.booked,
      r.capacity,
      fmtRate(fillRate(r.booked, r.capacity)),
      r.attended,
      r.no_show,
      fmtRate(attendanceRate(r.attended, r.no_show)),
    ];
  });
  return toCsv(headers, data);
}

/** Formats the aggregated admin analytics dashboard into a downloadable CSV summary. */
export function analyticsSummaryCsv(
  stats: DashboardStats,
  analytics: AdminAnalytics | null,
  meta: { period: string; branch: string },
): string {
  const rows: unknown[][] = [
    ["Filter", "Period", meta.period, "Branch", meta.branch, "", "", ""],
    ["KPI", "Sessions", stats.summary.sessionsCount, "Booked", stats.summary.totalBooked, "Capacity", stats.summary.totalCapacity, fmtRate(stats.summary.fillRate)],
    ["KPI", "Attended", stats.summary.totalAttended, "No-show", stats.summary.totalNoShow, "Attendance %", fmtRate(stats.summary.attendanceRate), ""],
    ["KPI", "Members total", stats.memberHealth.total, "Active", stats.memberHealth.active, "Expiring <=7d", stats.memberHealth.expiringSoon, `Expired: ${stats.memberHealth.expired}, Suspended: ${stats.memberHealth.suspended}`],
  ];
  if (analytics) {
    rows.push(["KPI", "Club visits", analytics.visits_total, "In club now", analytics.visits_now, "Renewals", analytics.renewals_count, `${analytics.revenue_kzt} KZT`]);
  }
  for (const b of stats.byBranch) {
    rows.push(["Branch", b.name, b.sessions, b.booked, b.capacity, fmtRate(b.fill_rate), `${b.attended}/${b.no_show}`, fmtRate(b.attendance_rate)]);
  }
  for (const c of stats.byClass) {
    rows.push(["Class", c.name, c.sessions, c.booked, c.capacity, fmtRate(c.fill_rate), `${c.attended}/${c.no_show}`, fmtRate(c.attendance_rate)]);
  }
  for (const tr of stats.byTrainer) {
    rows.push(["Trainer", tr.name, tr.sessions, tr.booked, tr.capacity, fmtRate(tr.fill_rate), `${tr.attended}/${tr.no_show}`, tr.avg_rating !== null ? `${tr.avg_rating.toFixed(1)} (${tr.reviews_count})` : "—"]);
  }
  return toCsv(["Section", "Name / Metric", "Value 1", "Value 2", "Value 3", "Value 4", "Value 5", "Value 6"], rows);
}
