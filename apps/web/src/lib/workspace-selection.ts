/*
 * Which workspace the UI is showing, remembered per browser. This is a convenience only: the
 * server authorises every request against the caller's memberships, whatever is stored here.
 * Storage can be unavailable (private mode, blocked site data), so every access is guarded and
 * the UI falls back to the first workspace.
 */
const KEY = "taskplanner.workspace";
const listeners = new Set<() => void>();
let memory: string | null = null;

export function getSelectedWorkspaceId(): string | null {
  try {
    return localStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

export function selectWorkspace(workspaceId: string): void {
  memory = workspaceId;
  try {
    localStorage.setItem(KEY, workspaceId);
  } catch {
    // Keep the in-memory choice for this tab.
  }
  for (const listener of listeners) listener();
}

export function subscribeToWorkspaceSelection(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/*
 * An invite link opened while signed out is remembered for this tab, so the user can sign in
 * (or sign up and confirm their email) and then land back on the invite.
 */
const INVITE_KEY = "taskplanner.pendingInvite";

export function rememberPendingInvite(token: string): void {
  try {
    sessionStorage.setItem(INVITE_KEY, token);
  } catch {
    // Without storage the user just opens the link again after signing in.
  }
}

export function peekPendingInvite(): string | null {
  try {
    return sessionStorage.getItem(INVITE_KEY);
  } catch {
    return null;
  }
}

export function clearPendingInvite(): void {
  try {
    sessionStorage.removeItem(INVITE_KEY);
  } catch {
    // Nothing stored.
  }
}

export function hasPendingInvite(): boolean {
  try {
    return sessionStorage.getItem(INVITE_KEY) !== null;
  } catch {
    return false;
  }
}
