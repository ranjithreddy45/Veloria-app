import { describe, expect, it } from "vitest";
import { dropLoggedCopies, newestFirst, talkTime, viaWords, visitEvents, withoutRecorded } from "./lead-timeline";

const at = (s: number) => new Date(Date.UTC(2026, 11, 19, 6, 0, s));

it("drops the logged copy of a message, one for one", () => {
  const logged = [5, 10, 600].map((s, i) => ({ id: i + 1, at: at(s), direction: "OUTBOUND" }));
  expect(dropLoggedCopies(logged, [{ at: at(0), direction: "OUTBOUND" }]).map((l) => l.id)).toEqual([2, 3]);
  expect(dropLoggedCopies(logged, [])).toHaveLength(3);
  // The customer wrote, the rep logged an answer a moment later: both stay.
  expect(dropLoggedCopies(logged, [{ at: at(0), direction: "INBOUND" }])).toHaveLength(3);
});

describe("a site visit", () => {
  const visit = { id: "v", createdAt: at(0), confirmedAt: null, completedAt: null, updatedAt: at(900) };
  it("shows each step when it happened, by who did it", () => {
    const e = visitEvents({ ...visit, status: "COMPLETED", completedAt: at(500) }, "For 10 Dec", "Asha", [
      { id: "a", at: at(60), status: "CONFIRMED", who: "Nayana" },
      { id: "b", at: at(500), status: "COMPLETED", who: "Meera" },
    ]);
    expect(e.map((x) => [x.title, x.at, x.who])).toEqual([
      ["Site visit booked", at(0), "Asha"],
      ["Site visit confirmed", at(60), "Nayana"],
      ["Site visit done", at(500), "Meera"],
    ]);
  });
  it("adds a step nobody logged, with no name", () => {
    expect(visitEvents({ ...visit, status: "CANCELLED" }, "", null, []).at(-1)).toMatchObject({ title: "Site visit cancelled", at: at(900), who: null });
    expect(visitEvents({ ...visit, status: "REQUESTED" }, "", null, [])).toHaveLength(1);
  });
});

it("keeps an old status change only where the full record has none", () => {
  expect(withoutRecorded([{ at: at(1) }, { at: at(50) }], [at(0)])).toEqual([{ at: at(50) }]);
});

it("newest first, and steady when two things share a moment", () => {
  const e = (id: string, s: number) => ({ id, kind: "note" as const, at: at(s), title: id, who: null });
  expect(newestFirst([e("b", 1), e("c", 9), e("a", 1)]).map((x) => x.id)).toEqual(["c", "a", "b"]);
});

it("talk time and paths read as words", () => {
  expect([0, 48, 60, 125].map(talkTime)).toEqual([null, "48 s", "1 min", "2 min 5 s"]);
  expect(viaWords("lead_page")).toBeNull();
  expect(viaWords("bulk")).toBe("with a bulk change");
});
