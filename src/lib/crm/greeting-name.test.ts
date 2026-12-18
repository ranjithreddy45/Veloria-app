import { describe, expect, it } from "vitest";

import { welcomeGreetingName } from "./greeting-name";

describe("welcomeGreetingName", () => {
  it("keeps a real first name", () => {
    expect(welcomeGreetingName("Priya")).toBe("Priya");
    expect(welcomeGreetingName("  Mohammed   Irfan ")).toBe("Mohammed Irfan");
    expect(welcomeGreetingName("ಪ್ರಿಯಾ")).toBe("ಪ್ರಿಯಾ");
  });

  it("does not greet a placeholder as if it were a name", () => {
    for (const p of ["Unnamed", "unknown", "Facebook", "[TEST]", "test", "Caller", "N/A", "-", "Lead", "Enquiry", "Configurator", "info", "sales"]) {
      expect(welcomeGreetingName(p)).toBe("there");
    }
  });

  it("does not greet a phone number", () => {
    expect(welcomeGreetingName("919812345678")).toBe("there");
    expect(welcomeGreetingName("+91 98123 45678")).toBe("there");
    expect(welcomeGreetingName("Caller 98123")).toBe("there");
  });

  it("falls back when there is nothing to greet", () => {
    expect(welcomeGreetingName("")).toBe("there");
    expect(welcomeGreetingName(null)).toBe("there");
    expect(welcomeGreetingName(undefined)).toBe("there");
    expect(welcomeGreetingName("***")).toBe("there");
  });

  it("keeps a name that merely contains a digit or two", () => {
    expect(welcomeGreetingName("Ravi2")).toBe("Ravi2");
  });

  it("caps an over-long value", () => {
    expect(welcomeGreetingName("A".repeat(80))).toHaveLength(40);
  });
});
