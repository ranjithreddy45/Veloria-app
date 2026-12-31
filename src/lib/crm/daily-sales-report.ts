// ============================================================
// The 7 PM sales report: what it says. Pure (no database).
//
// Owner, 21 Dec 2026: every day at 7 PM the CRM sends the sales team's
// performance, each team and each venue, by email and WhatsApp, to
// management, the Head of Sales, the salespeople, HR and accounts.
//
// "Closed" is the CRM's one rule (advances.ts): a booking closes the day the
// customer's first payment comes in (owner, 21 Dec 2026); "Achieved" is the
// value of those bookings. A lead marked Won with no payment is not closed. Only counts, staff names and venue names: no client
// name, phone or email is ever in this report.
//
// Collections (owner, 21 Dec 2026): the email also says how much came in, how
// much is still to collect, what is overdue and who it sits with. Company-wide
// totals and one row per salesperson only; no customer appears.
//
// Who sees whose collections (owner, 22 Dec 2026): a salesperson (Sales
// Executive or Sales Head role, but not the Head of Sales) gets the company
// totals and only their own row. Everyone else gets every row. The leaderboard
// stays the same for everyone.
//
// Not fixed for a week (owner, 22 Dec 2026): the CRM fix list's items whose
// owner was first reminded 7+ days ago and that are still open, one row per
// person (name, count, longest). Only in the full copy; a salesperson's own
// copy leaves it out (reportForViewer).
// ============================================================

import { ON_TIME_DAYS } from "@/lib/finance/collections";

export const REPORT_HOUR_IST = 19;
/** Sends that failed are retried by the 5-minute lane until this hour. */
export const REPORT_LAST_HOUR_IST = 21;

export interface ReportToday {
  newLeads: number;
  calls: number;
  connected: number;
  quotes: number;
  /** Bookings closed today (first payment came in today) and their value. */
  advances: number;
  advanceValue: number;
}

export interface ReportPerson extends ReportToday {
  name: string;
  /** Rupees, or bookings when only a booking target is set. */
  unit: "value" | "bookings";
  target: number;
  achieved: number;
  pct: number;
  toGo: number;
  /** Open leads whose follow-up time has passed. */
  overdue: number;
  /** Different leads they called or wrote a note on, today. */
  engagedToday: number;
  /** This month: leads they were given, worked and quoted, and bookings closed. */
  leadsMonth: number;
  engagedMonth: number;
  quotesMonth: number;
  bookedMonth: number;
  /** Leads marked Won this month with no payment recorded: not closed. */
  wonNoPay: number;
  /** Their open leads nobody has called or written a note on in 7 days. */
  cold: number;
}

/** Below this many untouched open leads, nobody is flagged for it. */
export const COLD_FLAG = 25;

/** Gold, silver, bronze by % of target; everyone after is a number. */
export function rankBadge(i: number): string {
  return ["🥇", "🥈", "🥉"][i] ?? `${i + 1}.`;
}

/** Closed this month out of the leads they worked this month. Null = worked none. */
export function closeRate(p: Pick<ReportPerson, "bookedMonth" | "engagedMonth">): number | null {
  return p.engagedMonth > 0 ? Math.round((p.bookedMonth / p.engagedMonth) * 100) : null;
}

export type Pace = "ahead" | "behind" | "none";

/** On pace for the month, behind it, or nothing booked yet. */
export function pace(p: Pick<ReportPerson, "pct" | "achieved">, expectedPct: number | null): Pace {
  if (p.achieved <= 0) return "none";
  return expectedPct === null || p.pct >= expectedPct ? "ahead" : "behind";
}

/** Today's good news, by name: bookings first, then the busiest. */
export function highlights(people: readonly ReportPerson[]): string[] {
  const out: string[] = [];
  for (const p of [...people].filter((x) => x.advances > 0).sort((a, b) => b.advanceValue - a.advanceValue)) {
    out.push(`🎉 ${firstName(p.name)} closed ${p.advances} today (${rupees(p.advanceValue)})`);
  }
  const top = <K extends keyof ReportPerson>(k: K) =>
    [...people].sort((a, b) => Number(b[k]) - Number(a[k]))[0];
  const engaged = top("engagedToday");
  if (engaged && engaged.engagedToday > 0) out.push(`⚡ ${firstName(engaged.name)} worked the most leads today (${engaged.engagedToday})`);
  const quotes = top("quotes");
  if (quotes && quotes.quotes > 0) out.push(`📝 ${firstName(quotes.name)} got the most quotes approved today (${quotes.quotes})`);
  const closed = top("bookedMonth");
  if (closed && closed.bookedMonth > 0) out.push(`🏆 ${firstName(closed.name)} has closed the most this month (${closed.bookedMonth})`);
  return out;
}

/** What each person should fix first. Facts only, no blame words. */
export function needsAttention(people: readonly ReportPerson[], dayOfMonth: number): string[] {
  const out: string[] = [];
  for (const p of people) {
    const name = firstName(p.name);
    if (p.achieved <= 0 && dayOfMonth > 3) out.push(`${name}: no booking yet this month (${amount(p.unit, p.toGo)} to go)`);
    if (p.engagedToday === 0) out.push(`${name}: no lead called or noted today`);
    if (p.cold >= COLD_FLAG) out.push(`${name}: ${p.cold} open leads not called or noted in 7 days`);
    if (p.wonNoPay > 0) out.push(`${name}: ${p.wonNoPay} lead${p.wonNoPay === 1 ? "" : "s"} marked Won this month with no payment recorded`);
  }
  return out;
}

export interface ReportTeam {
  label: string;
  newLeadsToday: number;
  leadsMonth: number;
  /** Bookings closed this month and their value. */
  advancesMonth: number;
  valueMonth: number;
}

export interface ReportVenue {
  name: string;
  newLeadsToday: number;
  leadsMonth: number;
  quotesMonth: number;
  advancesMonth: number;
  valueMonth: number;
}

export interface ReportTarget {
  unit: "value" | "bookings";
  target: number;
  achieved: number;
  pct: number;
  expectedPct: number;
  toGo: number;
  perDay: number;
  daysLeft: number;
}

/** One salesperson's money still to collect. No customer is named. */
export interface ReportCollectionsPerson {
  /** The salesperson's user id; null = no salesperson. Never printed. */
  userId: string | null;
  /** Null = the invoice has no salesperson (its lead has no owner). */
  name: string | null;
  outstanding: number;
  overdue: number;
  /** Payment steps past their due day and not paid. */
  overdueSteps: number;
  dueNext30: number;
  /** Paid by the due day, of the steps due in the last ON_TIME_DAYS days. Null = none fell due. */
  onTimePct: number | null;
}

/** Collections, company-wide. Counts and amounts only. */
export interface ReportCollections {
  /** Cash recorded today and this India month, by the date paid. */
  collectedToday: number;
  collectedMonth: number;
  outstanding: number;
  overdue: number;
  overdueSteps: number;
  /** Overdue money on events that are already over. */
  overdueAfterEvent: number;
  dueNext7: number;
  onTime: { pct: number | null; onTime: number; total: number };
  ageing: { label: string; amount: number; count: number }[];
  people: ReportCollectionsPerson[];
  /** True = trimmed to the reader's own row (see reportForViewer). */
  ownOnly?: boolean;
}

/** Roles whose readers see only their own collections row. */
const OWN_ROW_ROLES = new Set(["SALES_EXEC", "SALES_HEAD"]);

/**
 * Whose collections row a reader may see. Returns their user id when they are
 * a salesperson (and not the Head of Sales); null = they see every row.
 * An address that matches no user gets null: only admins set the list.
 */
export function collectionsViewer(user: { id: string; role: string } | null | undefined, headOfSalesId: string | null): string | null {
  if (!user || user.id === headOfSalesId) return null;
  return OWN_ROW_ROLES.has(user.role) ? user.id : null;
}

/**
 * The report as one reader gets it. ownUserId null = unchanged. A salesperson
 * gets only their own collections and WhatsApp rows, and no "Not fixed for a week" section.
 */
export function reportForViewer(r: DailySalesReport, ownUserId: string | null): DailySalesReport {
  if (ownUserId === null || (!r.collections && r.fixList === undefined && !r.chats)) return r;
  const out: DailySalesReport = { ...r };
  delete out.fixList; // the full copy only
  if (r.collections) {
    out.collections = { ...r.collections, people: r.collections.people.filter((p) => p.userId === ownUserId), ownOnly: true };
  }
  if (r.chats) out.chats = r.chats.filter((p) => p.userId === ownUserId);
  return out;
}

/** One person's CRM fix-list items reminded for 7+ days and still open. No record is named. */
export interface ReportFixListPerson {
  name: string;
  count: number;
  /** Whole days since the longest-waiting one was first reminded. */
  oldestDays: number;
}

/** WhatsApp chats by lead owner. Counts only. */
export interface ReportChatsPerson {
  userId: string | null;
  name: string | null;
  wroteToday: number;
  waiting: number;
  /** "3 h", or null when nobody waits. */
  longest: string | null;
}

export interface DailySalesReport {
  /** "Mon 21 Dec" */
  day: string;
  /** "December" */
  month: string;
  head: string | null;
  /** Day of the month in India, 1-31. */
  dayOfMonth: number;
  team: ReportTarget | null;
  today: ReportToday;
  people: ReportPerson[];
  teams: ReportTeam[];
  venues: ReportVenue[];
  /** Absent when it could not be loaded: the report still goes out. */
  collections?: ReportCollections;
  /** Fix-list items not fixed for a week. Absent = not loaded or the fix list is not on; the full copy only. */
  fixList?: ReportFixListPerson[];
  /** Absent = the chat watch is not on, or it could not be loaded. */
  chats?: ReportChatsPerson[];
  /** What waits for the Head of Sales. Absent = sales accountability is off, or it could not be loaded. */
  accountability?: { waiting: number; acted: number; late: number; deleted: number };
}

/** ₹14.1 L / ₹1.2 Cr / ₹45,000. */
export function rupees(n: number): string {
  const v = Math.round(n);
  if (Math.abs(v) >= 1_00_00_000) return `₹${trim(v / 1_00_00_000)} Cr`;
  if (Math.abs(v) >= 1_00_000) return `₹${trim(v / 1_00_000)} L`;
  return `₹${v.toLocaleString("en-IN")}`;
}

function trim(x: number): string {
  return (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, "");
}

function amount(unit: "value" | "bookings", n: number): string {
  return unit === "value" ? rupees(n) : `${n} booking${n === 1 ? "" : "s"}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** WhatsApp refuses parameters with newlines, tabs or 4+ spaces in a row. */
export function waText(v: string, max = 300): string {
  const flat = v.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : flat || "-";
}

export function todayLine(t: ReportToday): string {
  const parts = [
    `${t.newLeads} new lead${t.newLeads === 1 ? "" : "s"}`,
    `${t.calls} call${t.calls === 1 ? "" : "s"} (${t.connected} connected)`,
    `${t.quotes} quote${t.quotes === 1 ? "" : "s"} approved`,
    `${t.advances} closed${t.advances > 0 ? ` worth ${rupees(t.advanceValue)}` : ""}`,
  ];
  return parts.join(", ");
}

export function targetLine(t: ReportTarget | null): string {
  if (!t) return "No target set for this month";
  const pace = t.pct >= t.expectedPct ? "on track" : `behind (should be at ${t.expectedPct}%)`;
  return `${amount(t.unit, t.achieved)} of ${amount(t.unit, t.target)} (${t.pct}%), ${pace}. ${amount(t.unit, t.toGo)} to go, ${amount(t.unit, Math.ceil(t.perDay))} a day for ${t.daysLeft} day${t.daysLeft === 1 ? "" : "s"}`;
}

const NO_SALESPERSON = "No salesperson";

/** "Collected today ₹X · this month ₹Y · Still to collect ₹Z · Overdue ₹A (…) · Due this week ₹C · Paid on time P%". */
export function collectionsLine(c: ReportCollections): string {
  const overdue =
    c.overdueSteps > 0
      ? `Overdue ${rupees(c.overdue)} (${c.overdueSteps} payment${c.overdueSteps === 1 ? "" : "s"}${c.overdueAfterEvent > 0 ? `, ${rupees(c.overdueAfterEvent)} after the event` : ""})`
      : "Nothing overdue";
  return [
    `Collected today ${rupees(c.collectedToday)}`,
    `this month ${rupees(c.collectedMonth)}`,
    `Still to collect ${rupees(c.outstanding)}`,
    overdue,
    `Due this week ${rupees(c.dueNext7)}`,
    c.onTime.pct === null ? "Paid on time: nothing fell due in the last 90 days" : `Paid on time ${c.onTime.pct}%`,
  ].join(" · ");
}

/** "Overdue by age: 1–7 days ₹…, 8–30 days ₹…, …". Null = nothing overdue. */
export function ageingLine(c: ReportCollections): string | null {
  if (c.overdueSteps <= 0) return null;
  return `Overdue by age: ${c.ageing.map((a) => `${a.label} ${rupees(a.amount)}`).join(", ")}`;
}

/** One line per salesperson with overdue money, most overdue first. */
export function collectionsAttention(c: ReportCollections): string[] {
  return [...c.people]
    .filter((p) => p.overdue > 0)
    .sort((a, b) => b.overdue - a.overdue)
    .map((p) => `${p.name === null ? NO_SALESPERSON : firstName(p.name)}: ${rupees(p.overdue)} overdue on ${p.overdueSteps} payment${p.overdueSteps === 1 ? "" : "s"}`);
}

/** The positional values of the WhatsApp template, {{1}}..{{7}}, in order. */
export function reportWhatsAppParams(r: DailySalesReport): Record<string, string> {
  const people = r.people.length
    ? r.people.map((p, i) => `${rankBadge(i)} ${firstName(p.name)} ${p.pct}% (${amount(p.unit, p.achieved)}, ${p.bookedMonth} closed)`).join(" | ")
    : "No targets set";
  const teams = r.teams.length
    ? r.teams.map((t) => `${t.label.replace(/ events$/i, "")} ${t.leadsMonth} leads, ${t.advancesMonth} closed`).join(" | ")
    : "No leads yet";
  const venues = r.venues.filter((v) => v.advancesMonth > 0);
  const venueText = venues.length
    ? venues
        .slice(0, 4)
        .map((v) => `${shortVenue(v.name)} ${v.advancesMonth} (${rupees(v.valueMonth)})`)
        .join(" | ") + (venues.length > 4 ? ` and ${venues.length - 4} more` : "")
    : "Nothing closed yet this month";
  // WhatsApp caps the whole message near 1,024 characters. The template's own
  // words take about 250, so the seven values together stay within 770.
  return {
    "1": waText(r.day, 20),
    "2": waText(targetLine(r.team), 130),
    "3": waText(todayLine(r.today), 120),
    "4": waText(people, 200),
    "5": waText(teams, 150),
    "6": waText(venueText, 120),
    "7": waText(r.head ?? "the Head of Sales", 30),
  };
}

/** "Veloria Grand — KR Puram" → "KR Puram"; other hotels keep their name. */
export function shortVenue(name: string): string {
  const m = name.match(/^Veloria Grand\s*[-—–]\s*(.+)$/i);
  return (m ? m[1] : name).replace(/\s+/g, " ").trim();
}

export function reportSubject(r: DailySalesReport): string {
  return `Sales report ${r.day}: ${r.team ? `${r.team.pct}% of ${r.month} target` : `${r.today.advances} closed today`}`;
}

function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Headers may wrap onto two lines so every column fits the email's width.
const TH = 'style="text-align:left;vertical-align:bottom;padding:6px 6px;border-bottom:2px solid #006742;font-size:12px;color:#334155"';
const THR = 'style="text-align:right;vertical-align:bottom;padding:6px 6px;border-bottom:2px solid #006742;font-size:12px;color:#334155"';
const TD = 'style="padding:6px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a"';
const TDR = 'style="padding:6px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;text-align:right;white-space:nowrap"';

function table(head: string[], rows: string[][], rightFrom = 1): string {
  if (rows.length === 0) return '<p style="font-size:13px;color:#64748b">Nothing yet.</p>';
  const th = head.map((h, i) => `<th ${i >= rightFrom ? THR : TH}>${esc(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((c, i) => `<td ${i >= rightFrom ? TDR : TD}>${c}</td>`).join("")}</tr>`).join("");
  return `<div style="overflow-x:auto"><table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;min-width:360px">${`<tr>${th}</tr>`}${body}</table></div>`;
}

function h2(text: string): string {
  return `<h2 style="font-size:16px;color:#006742;margin:24px 0 8px">${esc(text)}</h2>`;
}

function pctCell(pct: number, expected: number | null): string {
  const color = expected !== null && pct < expected ? "#b91c1c" : "#047857";
  return `<span style="color:${color};font-weight:600">${pct}%</span>`;
}

/** "12 missed follow-ups waiting (3 over a day), 4 acted on today, 20 deleted leads to review." */
export function accountabilityLine(a: { waiting: number; acted: number; late: number; deleted: number }): string {
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return `${s(a.waiting, "missed follow-up")} waiting${a.late ? ` (${a.late} over a day)` : ""}, ${a.acted} acted on today, ${s(a.deleted, "deleted lead")} to review.`;
}

export function reportEmailHtml(r: DailySalesReport, appUrl: string): string {
  const expected = r.team?.expectedPct ?? null;
  const team = r.team
    ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:14px 16px;margin:12px 0">
<div style="font-size:12px;color:#047857;text-transform:uppercase;letter-spacing:.04em">${esc(r.month)} team target${r.head ? ` · ${esc(r.head)}` : ""}</div>
<div style="font-size:22px;font-weight:700;color:#0f172a;margin-top:4px">${esc(amount(r.team.unit, r.team.achieved))} <span style="font-size:14px;font-weight:400;color:#475569">of ${esc(amount(r.team.unit, r.team.target))}</span> · ${pctCell(r.team.pct, expected)}</div>
<div style="font-size:13px;color:#334155;margin-top:6px">${esc(amount(r.team.unit, r.team.toGo))} to go · ${esc(amount(r.team.unit, Math.ceil(r.team.perDay)))} a day for ${r.team.daysLeft} day${r.team.daysLeft === 1 ? "" : "s"} · an even month would be at ${r.team.expectedPct}% today${r.team.unit === "value" ? " · GST not counted" : ""}</div>
</div>`
    : `<p style="font-size:13px;color:#64748b">No team target is set for ${esc(r.month)}.</p>`;

  const chip = (pc: Pace) =>
    pc === "ahead"
      ? '<span style="background:#dcfce7;color:#166534;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;white-space:nowrap">On pace</span>'
      : pc === "behind"
        ? '<span style="background:#ffedd5;color:#9a3412;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;white-space:nowrap">Behind pace</span>'
        : '<span style="background:#fee2e2;color:#991b1b;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;white-space:nowrap">No booking yet</span>';
  const board = table(
    ["#", "Salesperson", "Achieved", "% of target", "To go", "Leads given", "Worked", "Quoted", "Closed", "Win rate"],
    r.people.map((p, i) => {
      const rate = closeRate(p);
      return [
        `<span style="font-size:16px">${rankBadge(i)}</span>`,
        `${esc(p.name)}<br>${chip(pace(p, expected))}`,
        `<b>${esc(amount(p.unit, p.achieved))}</b><br><span style="color:#64748b">of ${esc(amount(p.unit, p.target))}</span>`,
        pctCell(p.pct, expected),
        esc(amount(p.unit, p.toGo)),
        String(p.leadsMonth),
        String(p.engagedMonth),
        String(p.quotesMonth),
        String(p.bookedMonth),
        rate === null ? "–" : `${rate}%`,
      ];
    }),
    2,
  );
  const todayTable = table(
    ["Salesperson", "Leads worked", "Calls (connected)", "Quotes approved", "Closed", "Going cold", "Overdue follow-ups"],
    r.people.map((p) => [
      esc(p.name),
      p.engagedToday > 0 ? String(p.engagedToday) : '<span style="color:#b91c1c;font-weight:600">0</span>',
      `${p.calls} <span style="color:#64748b">(${p.connected})</span>`,
      String(p.quotes),
      p.advances > 0 ? `<b style="color:#047857">${p.advances} · ${esc(rupees(p.advanceValue))}</b>` : "0",
      p.cold >= COLD_FLAG ? `<span style="color:#b91c1c;font-weight:600">${p.cold}</span>` : String(p.cold),
      p.overdue > 0 ? `<span style="color:#b45309">${p.overdue}</span>` : "0",
    ]),
  );
  const good = highlights(r.people);
  const attention = needsAttention(r.people, r.dayOfMonth);
  const list = (items: string[], bg: string, border: string, title: string) =>
    items.length
      ? `<div style="background:${bg};border:1px solid ${border};border-radius:10px;padding:12px 16px;margin:12px 0"><div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px">${esc(title)}</div>${items
          .map((t) => `<div style="font-size:13px;color:#1e293b;margin:3px 0">${esc(t)}</div>`)
          .join("")}</div>`
      : "";
  const people = `${list(good, "#fefce8", "#fde68a", "Today's highlights")}
${h2(`${r.month} leaderboard`)}
${board}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Ranked by % of target. Closed = bookings whose first payment came in this month (a lead marked Won with no payment is not counted); Achieved = their value. Leads given = new leads assigned this month. Worked = different leads they called or wrote a note on this month. Win rate = closed ÷ worked. Pace = where an even month would be today (${expected ?? 0}%).</p>
${h2("Today, person by person")}
${todayTable}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Going cold = their open leads that nobody has called or noted in 7 days. Calls are counted from the phone system; a phone that is not connected shows 0.</p>
${list(attention, "#fef2f2", "#fecaca", "Needs attention")}
${r.accountability ? list([accountabilityLine(r.accountability)], "#f8fafc", "#cbd5e1", r.head ? `For ${r.head}` : "For the Head of Sales") : ""}
`;

  const collections = r.collections ? collectionsHtml(r.collections, list) : "";
  const fixList = r.fixList && r.fixList.length > 0 ? fixListHtml(r.fixList, appUrl) : "";

  const chats = r.chats && r.chats.length > 0 ? chatsHtml(r.chats, appUrl) : "";

  const teams = table(
    ["Team", "New leads today", `Leads in ${r.month}`, `Closed in ${r.month}`, "Closed value (without GST)"],
    r.teams.map((t) => [esc(t.label), String(t.newLeadsToday), String(t.leadsMonth), String(t.advancesMonth), esc(rupees(t.valueMonth))]),
  );

  const venues = table(
    ["Venue", "New leads today", `Leads in ${r.month}`, "Quotes approved", "Closed", "Closed value (without GST)"],
    r.venues.map((v) => [esc(v.name), String(v.newLeadsToday), String(v.leadsMonth), String(v.quotesMonth), String(v.advancesMonth), esc(rupees(v.valueMonth))]),
  );

  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:860px;margin:0 auto;color:#0f172a">
<h1 style="font-size:20px;margin:0 0 4px">Sales report · ${esc(r.day)}</h1>
<p style="font-size:13px;color:#475569;margin:0">Today: ${esc(todayLine(r.today))}.</p>
${team}
${people}${chats}${collections}${fixList}${h2("Each team")}
${teams}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Leads = came in this month. Closed = first payment came in this month, whenever the lead came in. "Unsorted" = the lead has no team set.</p>
${h2("Each venue")}
${venues}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">A lead counts under its hall, or the hall on its quotation. "No hall yet" = neither is set.</p>
<p style="margin:24px 0 0"><a href="${esc(appUrl)}/dashboard" style="background:#006742;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">Open the CRM</a></p>
<p style="font-size:11px;color:#94a3b8;margin-top:16px">Sent automatically by the CRM every day at 7 PM.</p>
</div>`;
}

function chatsHtml(rows: ReportChatsPerson[], appUrl: string): string {
  const sorted = [...rows].sort((a, b) => b.waiting - a.waiting || b.wroteToday - a.wroteToday);
  return `${h2("WhatsApp chats")}
${table(
  ["Lead owner", "Wrote today", "Still waiting", "Longest wait"],
  sorted.map((p) => [
    esc(p.name ?? NO_SALESPERSON),
    String(p.wroteToday),
    p.waiting > 0 ? `<span style="color:#b91c1c;font-weight:600">${p.waiting}</span>` : "0",
    esc(p.longest ?? "–"),
  ]),
)}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Still waiting = asked for a person, or wrote last and got no reply, in the last 14 days, and nobody has called, noted or taken over the chat since. <a href="${esc(appUrl)}/whatsapp/chats" style="color:#006742">See who is waiting</a></p>
`;
}

function fixListHtml(rows: ReportFixListPerson[], appUrl: string): string {
  const sorted = [...rows].sort((a, b) => b.count - a.count || b.oldestDays - a.oldestDays || a.name.localeCompare(b.name));
  return `${h2("Not fixed for a week")}
${table(
  ["Person", "Items", "Oldest"],
  sorted.map((p) => [esc(p.name), String(p.count), `<span style="color:#b91c1c;font-weight:600">${p.oldestDays} days</span>`]),
)}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Reminded every morning for 7 days or more and still not fixed or marked correct. <a href="${esc(appUrl)}/fix-list" style="color:#006742">Open the fix list</a></p>
`;
}

function onTimeCell(pct: number | null): string {
  if (pct === null) return "–";
  const color = pct >= 80 ? "#047857" : pct >= 50 ? "#b45309" : "#b91c1c";
  return `<span style="color:${color};font-weight:600">${pct}%</span>`;
}

function collectionsHtml(
  c: ReportCollections,
  list: (items: string[], bg: string, border: string, title: string) => string,
): string {
  const rows = c.people.map((p) => [
    p.name === null ? `<span style="color:#64748b">${NO_SALESPERSON}</span>` : esc(p.name),
    esc(rupees(p.outstanding)),
    p.overdue > 0
      ? `<span style="color:#b91c1c;font-weight:600">${esc(rupees(p.overdue))}</span> <span style="color:#64748b">(${p.overdueSteps})</span>`
      : "₹0",
    esc(rupees(p.dueNext30)),
    onTimeCell(p.onTimePct),
  ]);
  const ageing = ageingLine(c);
  return `${h2("Collections")}
<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:12px 16px;margin:12px 0;font-size:13px;color:#1e293b">${esc(collectionsLine(c))}</div>
${c.ownOnly ? '<p style="font-size:12px;color:#64748b;margin:0 0 6px">The totals above are the whole company\'s; the row below is yours only.</p>' : ""}
${c.ownOnly && rows.length === 0 ? '<p style="font-size:13px;color:#64748b">Nothing to collect on your bookings.</p>' : table(["Salesperson", "Still to collect", "Overdue (payments)", "Due in 30 days", "Paid on time"], rows)}
${ageing ? `<p style="font-size:13px;color:#334155;margin:8px 0 0">${esc(ageing)}</p>` : ""}
${list(collectionsAttention(c), "#fef2f2", "#fecaca", "Overdue payments to chase")}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Collected = payments recorded, by the date paid. Still to collect = what customers still owe on invoices sent. Overdue = a part of the payment plan whose due day has passed and is not paid. Paid on time = of the parts due in the last ${ON_TIME_DAYS} days, how many were paid by their due day. The salesperson is the owner of the booking's lead.</p>
`;
}
