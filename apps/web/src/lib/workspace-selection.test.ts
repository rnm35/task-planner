import { describe, expect, it, vi } from "vitest";
import {
  clearPendingInvite,
  getSelectedWorkspaceId,
  hasPendingInvite,
  peekPendingInvite,
  rememberPendingInvite,
  selectWorkspace,
  subscribeToWorkspaceSelection,
} from "./workspace-selection";

// These tests run in Node, where localStorage/sessionStorage don't exist: exactly the
// "storage unavailable" case (private mode, blocked site data) the module must survive.
describe("workspace selection without browser storage", () => {
  it("remembers the choice in memory and notifies subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToWorkspaceSelection(listener);
    selectWorkspace("ws-1");
    expect(getSelectedWorkspaceId()).toBe("ws-1");
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    selectWorkspace("ws-2");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("pending-invite helpers degrade to 'nothing pending' instead of throwing", () => {
    expect(() => rememberPendingInvite("token")).not.toThrow();
    expect(peekPendingInvite()).toBeNull();
    expect(hasPendingInvite()).toBe(false);
    expect(() => clearPendingInvite()).not.toThrow();
  });
});
