import { describe, expect, it } from "vitest";
import { chatSuggestions } from "./chat-suggestions";
import { claimsAllow } from "@/lib/permission-claims";

const offered = (role: string, entityType?: string, permsDel: string[] = []) =>
  chatSuggestions((p) => claimsAllow(role, { permsDel }, p), entityType).join("\n");

describe("chatSuggestions", () => {
  it("offers a salesperson calls and the target", () => {
    expect(offered("SALES_EXEC")).toMatch(/Who should I call now\?[\s\S]*target/);
  });

  it("offers Operations events, and nothing about leads or the pipeline", () => {
    const ops = offered("OPERATIONS", undefined, ["bookings:read"]);
    expect(ops).toMatch(/not ready for the events[\s\S]*no staff or vendors/);
    expect(ops).not.toMatch(/call|target|pipeline|customer/i);
  });

  it("starts with the record on screen, when the person may see it", () => {
    expect(offered("SALES_EXEC", "lead").split("\n")[0]).toBe("Brief me on this customer before I call");
    expect(offered("OPERATIONS", "booking").split("\n")[0]).toBe("What is not ready for this event?");
    expect(offered("OPERATIONS", "lead")).not.toContain("this customer");
  });
});
