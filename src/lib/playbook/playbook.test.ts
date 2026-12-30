import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import chapters from "./chapters.json";
import waves from "./wave.json";
import { entries, fromHash, findSteps, processes } from "./processes";
import { links } from "./workflow";

const cues = chapters.steps;
const bars = waves as Record<string, number[]>;

describe("playbook", () => {
  it("has six processes and 39 steps, each with an owner and a description", () => {
    expect(processes.map((p) => [p.id, p.steps.length])).toEqual([
      ["bd", 6], ["projects", 9], ["sales", 8], ["ops", 6], ["finance", 5], ["hr", 5],
    ]);
    for (const { step } of entries) {
      expect(step.owner).toBeTruthy();
      expect(step.description.length).toBeGreaterThan(30);
    }
  });

  it("joins every handoff to a step that exists", () => {
    for (const link of links) {
      if (link.source) expect(entries.some((e) => e.key === `${link.from}/${link.source}`)).toBe(true);
      if (link.destination) expect(entries.some((e) => e.key === `${link.to}/${link.destination}`)).toBe(true);
    }
  });

  it("tells Sales that the date is open until the advance is recorded and the slot is blocked", () => {
    const collect = fromHash("#sales/7").step;
    expect(collect.description).toContain("Block this slot");
    expect(collect.approval).toContain("30%");
    expect(fromHash("#sales/6").step.description).toContain("does not hold the date");
  });

  it("finds steps by any words", () => {
    expect(findSteps(entries, "payment run").map((e) => e.key)).toContain("finance/2");
    expect(findSteps(entries, "no-such-step")).toEqual([]);
  });
});

describe("playbook recording", () => {
  it("follows the order of the steps, with a waveform for each and no gaps in time", () => {
    const order = cues.map((c) => entries.findIndex((e) => e.key === c.key));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(cues[0].start).toBe(0);
    cues.forEach((cue, i) => {
      expect((cues[i + 1]?.start ?? chapters.duration) - cue.start).toBeGreaterThan(3);
      expect(bars[cue.key]).toHaveLength(96);
    });
    for (const p of processes) {
      expect(cues.some((c) => c.key.startsWith(p.id + "/"))).toBe(true);
      expect(bars[p.id]).toHaveLength(96);
    }
    expect(bars.all).toHaveLength(96);
  });

  // These said something the app does not do (30 Dec 2026). Take a step off this
  // list only when its new recording says what the step now says.
  it("leaves out the steps whose recording is out of date", () => {
    const spoken = cues.map((c) => c.key);
    for (const key of ["bd/5", "bd/6", "projects/9", "sales/1", "sales/5", "sales/6", "sales/7", "finance/2", "finance/5", "hr/2", "hr/3", "hr/5"]) {
      expect(spoken).not.toContain(key);
    }
    expect(spoken).toHaveLength(27);
  });

  it("is a file staff sign-in protects", () => {
    const source = readFileSync("src/app/(dashboard)/playbook/_components/audio-guide.tsx", "utf8");
    const path = /GUIDE_SRC = '([^']+)'/.exec(source)?.[1] ?? "";
    expect(existsSync("public" + path)).toBe(true);
    const middleware = readFileSync("middleware.ts", "utf8");
    expect(middleware).toContain('"/playbook"');
    // The sign-in check skips some file types; this one must not be among them.
    expect(middleware).not.toContain(path.slice(path.lastIndexOf(".") + 1) + "$");
  });
});
