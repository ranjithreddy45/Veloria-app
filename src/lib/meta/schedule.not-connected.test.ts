import { beforeEach, describe, expect, it, vi } from "vitest";

const count = vi.fn();
const creds = vi.fn();

vi.mock("@/lib/prisma", () => ({ prisma: { metaLeadJob: { count: (...a: unknown[]) => count(...a) } } }));
vi.mock("./graph", () => ({ getMetaCredentials: () => creds() }));
vi.mock("./backfill", () => ({ runMetaBackfill: vi.fn() }));

import { metaNotConnected } from "./schedule";

describe("metaNotConnected", () => {
  beforeEach(() => {
    count.mockReset();
    creds.mockReset();
  });

  it("is true with no token and nothing arriving from Meta", async () => {
    creds.mockResolvedValue({ pageAccessToken: null });
    count.mockResolvedValue(0);
    expect(await metaNotConnected()).toBe(true);
  });

  it("is false when a token exists, so a dead token still alerts", async () => {
    creds.mockResolvedValue({ pageAccessToken: "x" });
    expect(await metaNotConnected()).toBe(false);
    expect(count).not.toHaveBeenCalled();
  });

  it("is false when lead notices are arriving but there is no token to fetch them", async () => {
    creds.mockResolvedValue({ pageAccessToken: null });
    count.mockResolvedValue(3);
    expect(await metaNotConnected()).toBe(false);
  });

  it("is false when the check itself cannot be read", async () => {
    creds.mockRejectedValue(new Error("db down"));
    expect(await metaNotConnected()).toBe(false);
  });
});
