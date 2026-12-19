import { expect, it } from "vitest";
import { dropLoggedCopies, newestFirst, talkTime, viaWords, withoutRecorded } from "./lead-timeline";

const at = (s: number) => new Date(Date.UTC(2026, 11, 19, 6, 0, s));

it("drops the logged copy of a message, one for one", () => {
  const logged = [{ id: 1, at: at(5) }, { id: 2, at: at(10) }, { id: 3, at: at(600) }];
  expect(dropLoggedCopies(logged, [at(0)]).map((l) => l.id)).toEqual([2, 3]);
  expect(dropLoggedCopies(logged, [])).toHaveLength(3);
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
