import { describe, expect, it } from "vitest";
import { HR_OPS_ROLES } from "./access";
import { HR_TASK_STATUSES } from "./task-machine";
import { CHECK_STATE_LABEL, CHECKLIST_STATUS_LABEL, HR_OPS_ROLE_DISPLAY, HR_TASK_ACTION_LABEL, HR_TASK_NEEDS_NOTE, HR_TASK_STATUS_LABEL } from "./labels";

// Release-2 glossary (docs/hr-ops/release/SIMPLE_HR_BRIEF.md §3): only the words on screen change.
describe("HR-ops labels follow the plain-words glossary", () => {
  it("has a label and a button for every task status", () => {
    for (const s of HR_TASK_STATUSES) {
      expect(HR_TASK_STATUS_LABEL[s]).toBeTruthy();
      expect(HR_TASK_ACTION_LABEL[s]).toBeTruthy();
    }
  });

  it("uses the glossary words for statuses and buttons", () => {
    expect(HR_TASK_STATUS_LABEL.SUBMITTED).toBe("Waiting to be checked");
    expect(HR_TASK_STATUS_LABEL.REOPENED).toBe("Sent back");
    expect(HR_TASK_STATUS_LABEL.BLOCKED).toBe("Stuck: waiting on someone");
    expect(HR_TASK_STATUS_LABEL.ACKNOWLEDGED).toBe("Got it");
    expect(HR_TASK_ACTION_LABEL.SUBMITTED).toBe("Send for checking");
    expect(HR_TASK_ACTION_LABEL.REOPENED).toBe("Send back with a note");
    expect(HR_TASK_NEEDS_NOTE.REOPENED).toMatch(/sent back/);
    expect(CHECK_STATE_LABEL.PENDING).toBe("Waiting to be checked");
    expect(CHECKLIST_STATUS_LABEL.OPEN).toBe("To do");
  });

  it("never shows the old jargon on a status or button", () => {
    const words = [...Object.values(HR_TASK_STATUS_LABEL), ...Object.values(HR_TASK_ACTION_LABEL), ...Object.values(CHECK_STATE_LABEL), ...Object.values(CHECKLIST_STATUS_LABEL)];
    for (const w of words) expect(w).not.toMatch(/verif|acknowledg|awaiting|submit/i);
  });

  it("names the Verifier role as the checker in role pickers, and keeps every role", () => {
    expect(HR_OPS_ROLE_DISPLAY.VERIFIER).toBe("Verifier (checker)");
    for (const r of HR_OPS_ROLES) expect(HR_OPS_ROLE_DISPLAY[r]).toBeTruthy();
  });
});
