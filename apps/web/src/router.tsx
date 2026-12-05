import type { ComponentType } from "react";
import { createBrowserRouter } from "react-router";

/*
 * Every page is its own chunk, loaded when its route is first visited (React Router's `lazy`), so
 * the first load only carries the shell plus the page being opened. Heavy libraries come with the
 * pages that use them: drag and drop with the board, the date picker with the task form, QR codes
 * with security settings. The layout is lazy too: signed-out pages don't need it.
 *
 * With `lazy`, the router fetches a page's chunk before switching to it, so the current page stays
 * on screen while the next one loads (no flash of a spinner on fast connections).
 */
const page = (load: () => Promise<{ default: ComponentType }>) => async () => ({
  Component: (await load()).default,
});

const router = createBrowserRouter([
  {
    // Shown only on the very first load, while the opened page's chunk arrives.
    HydrateFallback: () => null,
    children: [
      { path: "/sign-in", lazy: page(() => import("./pages/SignIn")) },
      { path: "/sign-in/verify", lazy: page(() => import("./pages/VerifyTwoFactor")) },
      { path: "/sign-up", lazy: page(() => import("./pages/SignUp")) },
      { path: "/check-email", lazy: page(() => import("./pages/CheckEmail")) },
      { path: "/email-verified", lazy: page(() => import("./pages/EmailVerified")) },
      { path: "/forgot-password", lazy: page(() => import("./pages/ForgotPassword")) },
      { path: "/reset-password", lazy: page(() => import("./pages/ResetPassword")) },
      // Works signed in or out (see the page).
      { path: "/invite", lazy: page(() => import("./pages/Invite")) },
      {
        path: "/",
        lazy: page(() => import("./layouts/DashboardLayout")),
        children: [
          { index: true, lazy: page(() => import("./pages/Home")) },
          { path: "boards/:boardId", lazy: page(() => import("./pages/Board")) },
          { path: "settings/security", lazy: page(() => import("./pages/SecuritySettings")) },
          { path: "settings/tokens", lazy: page(() => import("./pages/AccessTokens")) },
          { path: "settings/workspace", lazy: page(() => import("./pages/WorkspaceSettings")) },
        ],
      },
    ],
  },
]);

export default router;
