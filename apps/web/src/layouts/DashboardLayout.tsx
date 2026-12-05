import { Navigate, Outlet } from "react-router";
import DemoBanner from "@/components/custom/demo-banner";
import NewWorkspaceDialog from "@/components/custom/new-workspace-dialog";
import Sidebar from "@/components/custom/sidebar";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage } from "@/lib/api";
import { useCurrentWorkspace } from "@/lib/queries";
import { hasPendingInvite } from "@/lib/workspace-selection";

/**
 * Shell for every signed-in page. Whether the user is signed in is decided by the server: /me
 * succeeds with a valid session cookie and returns 401 otherwise. (The browser can't inspect the
 * HttpOnly cookie, and shouldn't need to.)
 */
export default function DashboardLayout() {
  const { isError, error, isSuccess, workspace } = useCurrentWorkspace();

  if (error instanceof ApiError && error.status === 401) {
    return <Navigate to="/sign-in" replace />;
  }

  // Signed in with an invite link still waiting (opened while signed out): go back to it.
  if (isSuccess && hasPendingInvite()) {
    return <Navigate to="/invite" replace />;
  }

  if (isError) {
    return (
      <div className="mx-auto max-w-lg p-10 text-center">
        <h1 className="mb-2 text-xl font-semibold">Task Planner can&apos;t load your workspace</h1>
        <p className="text-muted-foreground">{errorMessage(error)}</p>
      </div>
    );
  }

  // Possible after leaving or deleting your last workspace.
  if (isSuccess && !workspace) {
    return (
      <div className="mx-auto flex max-w-lg flex-col items-center gap-4 p-10 text-center">
        <h1 className="text-xl font-semibold">You&apos;re not in any workspace</h1>
        <p className="text-muted-foreground">
          Create one to start adding boards, or open an invite link someone sent you.
        </p>
        <NewWorkspaceDialog trigger={<Button className="text-white">Create a workspace</Button>} />
      </div>
    );
  }

  // Wait for the account before drawing the page: what goes above the content (the demo banner)
  // depends on it, and drawing first made the whole page jump down when it arrived (measured as
  // most of the board's layout shift in Lighthouse). /me is one small request, usually cached.
  if (!isSuccess) return null;

  return (
    <div className="grid min-h-screen w-full md:grid-cols-[220px_1fr] lg:grid-cols-[280px_1fr]">
      <Sidebar />
      <div className="flex min-w-0 flex-col">
        <DemoBanner />
        <Outlet />
      </div>
    </div>
  );
}
