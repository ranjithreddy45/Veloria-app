import { expect, it } from "vitest";
import { closeToday, type CloseInput } from "./close-today";

const now = new Date("2026-12-19T06:00:00Z");
const on = (d: string) => new Date(`${d}T06:00:00Z`);
const lead = (id: string, over: Partial<CloseInput> = {}): CloseInput => ({ id, status: "CONTACTED", eventDate: null, followUpDate: null, lastContactAt: null, quoteTotal: null, quotedAt: null, ...over });
const ids = (l: CloseInput[]) => closeToday(l, now).items.map((i) => i.id);

it("a quotation with a near event leads, then a quotation, then a near event, then a warm lead", () => {
  expect(ids([
    lead("warm", { status: "QUALIFIED" }),
    lead("soon", { eventDate: on("2026-12-29") }),
    lead("quoted", { quoteTotal: 50_000 }),
    lead("both", { quoteTotal: 50_000, eventDate: on("2026-12-29") }),
  ])).toEqual(["both", "quoted", "soon", "warm"]);
});

it("leaves out cold leads, past events, and follow-ups planned for later", () => {
  expect(ids([
    lead("cold"),
    lead("past", { status: "QUALIFIED", eventDate: on("2026-12-18") }),
    lead("planned", { status: "QUALIFIED", followUpDate: on("2026-12-22") }),
    lead("due", { status: "QUALIFIED", followUpDate: on("2026-12-19") }),
    lead("late", { status: "QUALIFIED", followUpDate: on("2026-12-01") }),
  ])).toEqual(["due", "late"]);
});

it("a lead worked today counts as done and makes room for the next", () => {
  const six = ["a", "b", "c", "d", "e", "f"].map((id) => lead(id, { status: "QUALIFIED" }));
  expect(closeToday(six, now)).toMatchObject({ waiting: 6, done: 0 });
  six[0].lastContactAt = on("2026-12-19");
  const r = closeToday(six, now);
  expect(r).toMatchObject({ waiting: 5, done: 1 });
  expect(r.items.map((i) => i.id)).toEqual(["b", "c", "d", "e", "f"]);
});

it("says what to do and why", () => {
  const [a] = closeToday([lead("a", { eventDate: on("2026-12-31"), quoteTotal: 1, quotedAt: on("2026-12-15"), lastContactAt: on("2026-12-18") })], now).items;
  expect(a).toMatchObject({ step: "Ask for the advance", reasons: ["Event in 12 days", "Quotation given 4 days ago, no advance yet", "Last contact yesterday"] });
  const [b] = closeToday([lead("b", { eventDate: on("2026-12-19") })], now).items;
  expect(b).toMatchObject({ step: "Give a quotation", reasons: ["Event is today", "No quotation yet", "Never contacted"] });
});
