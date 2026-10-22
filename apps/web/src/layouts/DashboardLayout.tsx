import { Outlet } from "react-router";
import Sidebar from "@/components/custom/sidebar";
import { ApiError, errorMessage } from "@/lib/api";
import { useCurrentWorkspace } from "@/lib/queries";

export default function DashboardLayout() {
  const { isError, error, isSuccess, workspace } = useCurrentWorkspace();

  if (isError || (isSuccess && !workspace)) {
    // The API runs as a single seeded user; without the seed there is no one to act as.
    const unauthenticated = error instanceof ApiError && error.status === 401;
    return (
      <div className="mx-auto max-w-lg p-10 text-center">
        <h1 className="mb-2 text-xl font-semibold">Task Planner can&apos;t load your workspace</h1>
        <p className="text-muted-foreground">
          {unauthenticated || !error
            ? "No demo user or workspace found. Run `pnpm db:seed` and reload."
            : errorMessage(error)}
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
