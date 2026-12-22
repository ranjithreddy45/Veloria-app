// ============================================================
// Fix list: the daily message. Pure (no database).
// Spec: docs/fix-list/SPEC.md
//
// One message per person per day: what they must fix, grouped by check, oldest
// first. A manager also gets "Your team — not fixed for 3+ days", grouped by
// person. Plain words; staff names and the checks' own staff-safe labels only.
// Every value is HTML-escaped; every link is absolute.
// ============================================================

import { waText } from "@/lib/crm/daily-sales-report";
import { FIX_CHECK_KEYS } from "./types";
import { MANAGER_AFTER_DAYS, ageInDays, fixStage } from "./escalation";

/** Lines shown per check (and per team member) before "and N more". */
export const DIGEST_LINES = 10;

export const FIX_LIST_PATH = "/fix-list";

export function fixListAppUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "https://app.theveloriagrand.com";
}

export interface DigestCheckInfo {
  key: string;
  title: string;
  howToFix: string;
}

export interface DigestItem {
  id: string;
  checkKey: string;
  label: string;
  /** App-relative link to where the fix happens. */
  href: string;
  ageDays: number;
}

export interface DigestTeamPerson {
  userId: string;
  name: string;
  items: DigestItem[];
}

export interface DigestInput {
  /** The reader's name, as the CRM has it. */
  name: string;
  /** "Tue 22 Dec" */
  dayLabel: string;
  /** The reader's own open items. */
  items: DigestItem[];
  /** Their team's items not fixed for 3+ days (managers only). */
  team: DigestTeamPerson[];
  checks: readonly DigestCheckInfo[];
  appUrl: string;
}

export interface PersonDigest {
  subject: string;
  /** The whole email. */
  html: string;
  /** The email's sections without the greeting, button and footer (the preview reuses it). */
  bodyHtml: string;
  text: string;
  bell: { title: string; message: string };
  /** Positional {{1}} name, {{2}} count, {{3}} link, in that order. Null = nothing of their own to fix. */
  whatsapp: { name: string; count: string; link: string } | null;
  ownCount: number;
  teamCount: number;
  /** Every item listed in this message (own + team), for lastNotifiedDay. */
  itemIds: string[];
}

// ------------------------------------------------------------
// Who gets what
// ------------------------------------------------------------

export interface OpenFixItem {
  id: string;
  checkKey: string;
  ownerUserId: string;
  label: string;
  href: string;
  since: Date;
  resolvedAt?: Date | null;
  dismissedAt?: Date | null;
}

export interface RecipientPlan {
  own: DigestItem[];
  /** ownerUserId → their items aged 3+ days. */
  team: Map<string, DigestItem[]>;
}

/**
 * Sort open items into each reader's message. Every open, not-dismissed item
 * goes to its owner; at 3+ days it also goes to each of the owner's managers
 * (never to the owner themselves as their own manager).
 */
export function planRecipients(items: readonly OpenFixItem[], managersOf: ReadonlyMap<string, readonly string[]>, now: Date): Map<string, RecipientPlan> {
  const out = new Map<string, RecipientPlan>();
  const plan = (uid: string) => {
    let p = out.get(uid);
    if (!p) {
      p = { own: [], team: new Map() };
      out.set(uid, p);
    }
    return p;
  };
  for (const it of items) {
    if (it.resolvedAt || it.dismissedAt) continue;
    const ageDays = ageInDays(it.since, now);
    const d: DigestItem = { id: it.id, checkKey: it.checkKey, label: it.label, href: it.href, ageDays };
    plan(it.ownerUserId).own.push(d);
    if (fixStage(ageDays) === "OWNER") continue;
    for (const m of new Set(managersOf.get(it.ownerUserId) ?? [])) {
      if (m === it.ownerUserId) continue;
      const team = plan(m).team;
      team.set(it.ownerUserId, [...(team.get(it.ownerUserId) ?? []), d]);
    }
  }
  return out;
}

// ------------------------------------------------------------
// Words
// ------------------------------------------------------------

export function esc(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** An app-relative link made absolute. Anything else goes to the fix list. */
export function absoluteLink(appUrl: string, href: string): string {
  const base = appUrl.replace(/\/$/, "");
  return href.startsWith("/") && !href.startsWith("//") ? `${base}${href}` : `${base}${FIX_LIST_PATH}`;
}

export function ageText(days: number): string {
  return days <= 0 ? "since today" : days === 1 ? "1 day" : `${days} days`;
}

function items(n: number): string {
  return `${n} item${n === 1 ? "" : "s"}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

const checkOrder = (key: string) => {
  const i = (FIX_CHECK_KEYS as readonly string[]).indexOf(key);
  return i === -1 ? FIX_CHECK_KEYS.length : i;
};
const oldestFirst = (a: DigestItem, b: DigestItem) => b.ageDays - a.ageDays || a.label.localeCompare(b.label);

export interface DigestGroup {
  check: DigestCheckInfo;
  items: DigestItem[];
}

/** Items grouped by check (in the checks' fixed order), oldest first in each. */
export function groupByCheck(list: readonly DigestItem[], checks: readonly DigestCheckInfo[]): DigestGroup[] {
  const info = new Map(checks.map((c) => [c.key, c]));
  const groups = new Map<string, DigestItem[]>();
  for (const it of list) groups.set(it.checkKey, [...(groups.get(it.checkKey) ?? []), it]);
  return [...groups.entries()]
    .sort(([a], [b]) => checkOrder(a) - checkOrder(b) || a.localeCompare(b))
    .map(([key, rows]) => ({
      check: info.get(key) ?? { key, title: key.replace(/_/g, " "), howToFix: "" },
      items: [...rows].sort(oldestFirst),
    }));
}

// ------------------------------------------------------------
// Email look: the same as the 7 PM sales report.
// ------------------------------------------------------------

const TD = 'style="padding:6px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a"';
const TDR = 'style="padding:6px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;text-align:right;white-space:nowrap"';
const LINK = 'style="color:#006742;text-decoration:underline"';
const WRAP = 'style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:860px;margin:0 auto;color:#0f172a"';

function h2(text: string): string {
  return `<h2 style="font-size:16px;color:#006742;margin:24px 0 8px">${esc(text)}</h2>`;
}

function ageCell(days: number): string {
  const t = esc(ageText(days));
  return days >= MANAGER_AFTER_DAYS ? `<span style="color:#b91c1c;font-weight:600">${t}</span>` : t;
}

function rowsTable(rows: string[][]): string {
  const body = rows.map((r) => `<tr>${r.map((c, i) => `<td ${i === r.length - 1 ? TDR : TD}>${c}</td>`).join("")}</tr>`).join("");
  return `<div style="overflow-x:auto"><table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%">${body}</table></div>`;
}

function moreLine(n: number, appUrl: string): string {
  return n > 0
    ? `<p style="font-size:13px;color:#475569;margin:6px 0 0">and ${n} more — <a href="${esc(absoluteLink(appUrl, FIX_LIST_PATH))}" ${LINK}>see them all</a></p>`
    : "";
}

function itemLink(it: DigestItem, appUrl: string): string {
  return `<a href="${esc(absoluteLink(appUrl, it.href))}" ${LINK}>${esc(it.label)}</a>`;
}

function ownHtml(groups: DigestGroup[], appUrl: string): string {
  return groups
    .map((g) => {
      const shown = g.items.slice(0, DIGEST_LINES);
      return `${h2(`${g.check.title} (${g.items.length})`)}
${g.check.howToFix ? `<p style="font-size:13px;color:#475569;margin:0 0 6px">${esc(g.check.howToFix)}</p>` : ""}
${rowsTable(shown.map((it) => [itemLink(it, appUrl), ageCell(it.ageDays)]))}
${moreLine(g.items.length - shown.length, appUrl)}`;
    })
    .join("\n");
}

function teamHtml(team: DigestTeamPerson[], checks: readonly DigestCheckInfo[], appUrl: string): string {
  if (team.length === 0) return "";
  const title = new Map(checks.map((c) => [c.key, c.title]));
  const people = team
    .map((p) => {
      const sorted = [...p.items].sort(oldestFirst);
      const shown = sorted.slice(0, DIGEST_LINES);
      return `<div style="font-size:14px;font-weight:700;color:#0f172a;margin:14px 0 4px">${esc(p.name)} · ${esc(items(p.items.length))}</div>
${rowsTable(shown.map((it) => [`<span style="color:#64748b">${esc(title.get(it.checkKey) ?? it.checkKey)}</span>`, itemLink(it, appUrl), ageCell(it.ageDays)]))}
${moreLine(sorted.length - shown.length, appUrl)}`;
    })
    .join("\n");
  return `${h2(`Your team — not fixed for ${MANAGER_AFTER_DAYS}+ days`)}
<p style="font-size:13px;color:#475569;margin:0 0 6px">These are on your team's lists and have waited ${MANAGER_AFTER_DAYS} days or more. Please check with each person.</p>
${people}`;
}

function sortedTeam(team: DigestTeamPerson[]): DigestTeamPerson[] {
  return team.filter((p) => p.items.length > 0).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
}

// ------------------------------------------------------------
// One person's message
// ------------------------------------------------------------

export function buildDigest(input: DigestInput): PersonDigest {
  const { appUrl } = input;
  const groups = groupByCheck(input.items, input.checks);
  const team = sortedTeam(input.team);
  const ownCount = input.items.length;
  const teamCount = team.reduce((n, p) => n + p.items.length, 0);
  const listLink = absoluteLink(appUrl, FIX_LIST_PATH);

  const teamPhrase = `your team has ${teamCount} not fixed for ${MANAGER_AFTER_DAYS}+ days`;
  const subject = ownCount > 0 ? `CRM fix list: ${ownCount} to fix` : `CRM fix list: ${teamPhrase}`;
  const intro =
    ownCount > 0
      ? `You have ${items(ownCount)} to fix in the CRM today. Each line below opens the record. Once it is right, it drops off your list by itself.`
      : `Nothing of your own to fix today, but ${teamPhrase}.`;

  const bodyHtml = `${ownHtml(groups, appUrl)}
${teamHtml(team, input.checks, appUrl)}`;

  const html = `<div ${WRAP}>
<h1 style="font-size:20px;margin:0 0 4px">CRM fix list · ${esc(input.dayLabel)}</h1>
<p style="font-size:14px;color:#334155;margin:8px 0 0">Hi ${esc(firstName(input.name))},</p>
<p style="font-size:14px;color:#334155;margin:6px 0 0">${esc(intro)}</p>
${bodyHtml}
<p style="font-size:13px;color:#475569;margin:16px 0 0">If something on your list is already correct, open it on the fix list, press "This is correct" and say why. It will stop coming back.</p>
<p style="margin:20px 0 0"><a href="${esc(listLink)}" style="background:#006742;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">Open my fix list</a></p>
<p style="font-size:11px;color:#94a3b8;margin-top:16px">Sent automatically by the CRM once a day at 10 AM while something is waiting.</p>
</div>`;

  const textLines: string[] = [`CRM fix list · ${input.dayLabel}`, "", `Hi ${firstName(input.name)},`, intro];
  for (const g of groups) {
    textLines.push("", `${g.check.title} (${g.items.length})`);
    if (g.check.howToFix) textLines.push(g.check.howToFix);
    for (const it of g.items.slice(0, DIGEST_LINES)) textLines.push(`- ${it.label} (${ageText(it.ageDays)}): ${absoluteLink(appUrl, it.href)}`);
    if (g.items.length > DIGEST_LINES) textLines.push(`  and ${g.items.length - DIGEST_LINES} more`);
  }
  if (team.length > 0) {
    textLines.push("", `Your team — not fixed for ${MANAGER_AFTER_DAYS}+ days`);
    for (const p of team) {
      textLines.push(`${p.name}: ${items(p.items.length)}`);
      for (const it of [...p.items].sort(oldestFirst).slice(0, DIGEST_LINES)) textLines.push(`- ${it.label} (${ageText(it.ageDays)}): ${absoluteLink(appUrl, it.href)}`);
      if (p.items.length > DIGEST_LINES) textLines.push(`  and ${p.items.length - DIGEST_LINES} more`);
    }
  }
  textLines.push("", `Open your fix list: ${listLink}`);

  const bellParts = groups.map((g) => `${g.check.title}: ${g.items.length}`);
  if (teamCount > 0) bellParts.push(`Your team: ${teamCount} not fixed for ${MANAGER_AFTER_DAYS}+ days`);

  return {
    subject,
    html,
    bodyHtml,
    text: textLines.join("\n"),
    bell: { title: subject, message: bellParts.join(" · ") },
    whatsapp:
      ownCount > 0
        ? { name: waText(firstName(input.name), 40), count: String(ownCount), link: waText(listLink, 200) }
        : null,
    ownCount,
    teamCount,
    itemIds: [...new Set([...input.items.map((i) => i.id), ...team.flatMap((p) => p.items.map((i) => i.id))])],
  };
}

// ------------------------------------------------------------
// Preview: everything in one email to FIX_LIST_PREVIEW_TO.
// ------------------------------------------------------------

export interface PreviewEntry {
  name: string;
  email: string | null;
  /** What this person would get in "on" mode, e.g. ["email", "bell", "WhatsApp"]. */
  channels: string[];
  digest: PersonDigest;
}

export function buildPreviewEmail(entries: readonly PreviewEntry[], dayLabel: string, appUrl: string): { subject: string; html: string; text: string } {
  const people = entries.length;
  const total = entries.reduce((n, e) => n + e.digest.ownCount, 0);
  const subject = `[Preview] CRM fix list ${dayLabel}: ${people} ${people === 1 ? "person" : "people"}, ${items(total)}`;
  const banner = `<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:12px 16px;margin:12px 0;font-size:13px;color:#78350f">Preview only: nobody else got anything. When the fix list is switched on, each person below gets their own message at 10 AM.</div>`;
  const sections = entries
    .map(
      (e) => `<div style="border-top:3px solid #006742;margin:28px 0 0;padding-top:8px">
<div style="font-size:18px;font-weight:700;color:#0f172a">${esc(e.name)}</div>
<div style="font-size:12px;color:#64748b;margin-top:2px">${esc(e.email ?? "no email")} · would get: ${esc(e.channels.join(", ") || "nothing (no email, no phone)")} · subject "${esc(e.digest.subject)}"</div>
${e.digest.bodyHtml}
</div>`,
    )
    .join("\n");
  const html = `<div ${WRAP}>
<h1 style="font-size:20px;margin:0 0 4px">CRM fix list (preview) · ${esc(dayLabel)}</h1>
${banner}
${people === 0 ? '<p style="font-size:14px;color:#334155">Nothing to fix for anyone today.</p>' : sections}
<p style="margin:24px 0 0"><a href="${esc(absoluteLink(appUrl, FIX_LIST_PATH))}" style="background:#006742;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-size:14px">Open the fix list</a></p>
</div>`;
  const text = [
    `CRM fix list (preview) · ${dayLabel}`,
    "Preview only: nobody else got anything.",
    ...entries.flatMap((e) => ["", `===== ${e.name} (${e.channels.join(", ") || "nothing"}) =====`, e.digest.text]),
  ].join("\n");
  return { subject, html, text };
}
