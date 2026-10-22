import { Navigate, Outlet } from "react-router";
import Sidebar from "@/components/custom/sidebar";
import { ApiError, errorMessage } from "@/lib/api";
import { useCurrentWorkspace } from "@/lib/queries";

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

  if (isError || (isSuccess && !workspace)) {
    return (
      <div className="mx-auto max-w-lg p-10 text-center">
        <h1 className="mb-2 text-xl font-semibold">Task Planner can&apos;t load your workspace</h1>
        <p className="text-muted-foreground">
          {error ? errorMessage(error) : "Your account isn't a member of any workspace."}
        </p>
      </div>
    );
  }

  return (
    <div className="grid min-h-screen w-full md:grid-cols-[220px_1fr] lg:grid-cols-[280px_1fr]">
      <Sidebar />
      <Outlet />
    </div>
  );
}
