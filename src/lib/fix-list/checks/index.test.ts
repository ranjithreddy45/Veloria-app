import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { FIX_CHECK_KEYS } from "@/lib/fix-list/types";
import { FIX_CHECKS } from "./index.server";

describe("FIX_CHECKS", () => {
  it("has one check per key, in FIX_CHECK_KEYS order, each with a title and how-to-fix", () => {
    expect(FIX_CHECKS.map((c) => c.key)).toEqual([...FIX_CHECK_KEYS]);
    for (const c of FIX_CHECKS) {
      expect(c.title.length).toBeGreaterThan(5);
      expect(c.howToFix.length).toBeGreaterThan(5);
      expect(typeof c.find).toBe("function");
    }
  });
});
