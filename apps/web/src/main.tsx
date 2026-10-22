import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { ApiError } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import { ThemeProvider } from "@/theme-provider";
import router from "./router";
import "./index.css";

const queryClient: QueryClient = new QueryClient({
  // A 401 from any query means the session expired or was revoked (e.g. "sign out of all
  // devices" elsewhere). Refetch /me, which also fails, and the layout redirects to sign-in.
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (
        error instanceof ApiError &&
        error.status === 401 &&
        query.queryKey[0] !== queryKeys.me[0]
      ) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      }
    },
  }),
  defaultOptions: {
    queries: {
      // Retrying a 4xx (not found, forbidden, invalid) can't succeed; only retry other failures.
      retry: (failureCount, error) =>
        !(error instanceof ApiError && error.status < 500) && failureCount < 2,
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing from index.html");

createRoot(root).render(
  <StrictMode>
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);
