// ============================================================
// The 7 PM sales report: what it says. Pure (no database).
//
// Owner, 21 Dec 2026: every day at 7 PM the CRM sends the sales team's
// performance, each team and each venue, by email and WhatsApp, to
// management, the Head of Sales, the salespeople, HR and accounts.
//
// "Achieved" is the CRM's one rule (advances.ts): the value of the bookings
// whose advance came in. Only counts, staff names and venue names: no client
// name, phone or email is ever in this report.
// ============================================================

export const REPORT_HOUR_IST = 19;
/** Sends that failed are retried by the 5-minute lane until this hour. */
export const REPORT_LAST_HOUR_IST = 21;

export interface ReportToday {
  newLeads: number;
  calls: number;
  connected: number;
  quotes: number;
  won: number;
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
}

export interface ReportTeam {
  label: string;
  newLeadsToday: number;
  leadsMonth: number;
  wonMonth: number;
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

export interface DailySalesReport {
  /** "Mon 21 Dec" */
  day: string;
  /** "December" */
  month: string;
  head: string | null;
  team: ReportTarget | null;
  today: ReportToday;
  people: ReportPerson[];
  teams: ReportTeam[];
  venues: ReportVenue[];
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
    `${t.won} won`,
    `${t.advances} advance${t.advances === 1 ? "" : "s"}${t.advances > 0 ? ` worth ${rupees(t.advanceValue)}` : ""}`,
  ];
  return parts.join(", ");
}

export function targetLine(t: ReportTarget | null): string {
  if (!t) return "No target set for this month";
  const pace = t.pct >= t.expectedPct ? "on track" : `behind (should be at ${t.expectedPct}%)`;
  return `${amount(t.unit, t.achieved)} of ${amount(t.unit, t.target)} (${t.pct}%), ${pace}. ${amount(t.unit, t.toGo)} to go, ${amount(t.unit, Math.ceil(t.perDay))} a day for ${t.daysLeft} day${t.daysLeft === 1 ? "" : "s"}`;
}

/** The positional values of the WhatsApp template, {{1}}..{{7}}, in order. */
export function reportWhatsAppParams(r: DailySalesReport): Record<string, string> {
  const people = r.people.length
    ? r.people.map((p) => `${firstName(p.name)} ${amount(p.unit, p.achieved)} of ${amount(p.unit, p.target)} (${p.pct}%)`).join(" | ")
    : "No targets set";
  const teams = r.teams.length
    ? r.teams.map((t) => `${t.label.replace(/ events$/i, "")} ${t.leadsMonth} leads, ${t.wonMonth} won, ${t.advancesMonth} booked`).join(" | ")
    : "No leads yet";
  const venues = r.venues.filter((v) => v.advancesMonth > 0);
  const venueText = venues.length
    ? venues
        .slice(0, 4)
        .map((v) => `${shortVenue(v.name)} ${v.advancesMonth} (${rupees(v.valueMonth)})`)
        .join(" | ") + (venues.length > 4 ? ` and ${venues.length - 4} more` : "")
    : "No advances yet this month";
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
  return `Sales report ${r.day}: ${r.team ? `${r.team.pct}% of ${r.month} target` : `${r.today.advances} advances today`}`;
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

export function reportEmailHtml(r: DailySalesReport, appUrl: string): string {
  const expected = r.team?.expectedPct ?? null;
  const team = r.team
    ? `<div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:14px 16px;margin:12px 0">
<div style="font-size:12px;color:#047857;text-transform:uppercase;letter-spacing:.04em">${esc(r.month)} team target${r.head ? ` · ${esc(r.head)}` : ""}</div>
<div style="font-size:22px;font-weight:700;color:#0f172a;margin-top:4px">${esc(amount(r.team.unit, r.team.achieved))} <span style="font-size:14px;font-weight:400;color:#475569">of ${esc(amount(r.team.unit, r.team.target))}</span> · ${pctCell(r.team.pct, expected)}</div>
<div style="font-size:13px;color:#334155;margin-top:6px">${esc(amount(r.team.unit, r.team.toGo))} to go · ${esc(amount(r.team.unit, Math.ceil(r.team.perDay)))} a day for ${r.team.daysLeft} day${r.team.daysLeft === 1 ? "" : "s"} · an even month would be at ${r.team.expectedPct}% today</div>
</div>`
    : `<p style="font-size:13px;color:#64748b">No team target is set for ${esc(r.month)}.</p>`;

  const people = table(
    ["Salesperson", "Achieved", "Target", "%", "To go", "Leads today", "Calls today", "Quotes today", "Advances today", "Overdue follow-ups"],
    r.people.map((p) => [
      esc(p.name),
      esc(amount(p.unit, p.achieved)),
      esc(amount(p.unit, p.target)),
      pctCell(p.pct, expected),
      esc(amount(p.unit, p.toGo)),
      String(p.newLeads),
      `${p.calls} <span style="color:#64748b">(${p.connected})</span>`,
      String(p.quotes),
      p.advances > 0 ? `${p.advances} · ${esc(rupees(p.advanceValue))}` : "0",
      p.overdue > 0 ? `<span style="color:#b91c1c;font-weight:600">${p.overdue}</span>` : "0",
    ]),
  );

  const teams = table(
    ["Team", "New leads today", `Leads in ${r.month}`, `Won in ${r.month}`, "Advances", "Advance value"],
    r.teams.map((t) => [esc(t.label), String(t.newLeadsToday), String(t.leadsMonth), String(t.wonMonth), String(t.advancesMonth), esc(rupees(t.valueMonth))]),
  );

  const venues = table(
    ["Venue", "New leads today", `Leads in ${r.month}`, "Quotes approved", "Advances", "Advance value"],
    r.venues.map((v) => [esc(v.name), String(v.newLeadsToday), String(v.leadsMonth), String(v.quotesMonth), String(v.advancesMonth), esc(rupees(v.valueMonth))]),
  );

  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:860px;margin:0 auto;color:#0f172a">
<h1 style="font-size:20px;margin:0 0 4px">Sales report · ${esc(r.day)}</h1>
<p style="font-size:13px;color:#475569;margin:0">Today: ${esc(todayLine(r.today))}.</p>
${team}
${h2("Each salesperson")}
${people}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Achieved = value of bookings whose advance came in this month. Calls in brackets = connected. Red % = behind an even pace for the month.</p>
${h2("Each team")}
${teams}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">Leads = came in this month. Won = marked Won this month, whenever the lead came in.</p>
${h2("Each venue")}
${venues}
<p style="font-size:12px;color:#64748b;margin:6px 0 0">A lead counts under its hall, or the hall on its quotation. "No hall yet" = neither is set.</p>
<p style="margin:24px 0 0"><a href="${esc(appUrl)}/dashboard" style="background:#006742;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">Open the CRM</a></p>
<p style="font-size:11px;color:#94a3b8;margin-top:16px">Sent automatically by the CRM every day at 7 PM.</p>
</div>`;
}
