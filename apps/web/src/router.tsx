import { createBrowserRouter } from "react-router";
import DashboardLayout from "./layouts/DashboardLayout";
import BoardPage from "./pages/Board";
import CheckEmailPage from "./pages/CheckEmail";
import EmailVerifiedPage from "./pages/EmailVerified";
import ForgotPasswordPage from "./pages/ForgotPassword";
import HomePage from "./pages/Home";
import InvitePage from "./pages/Invite";
import ResetPasswordPage from "./pages/ResetPassword";
import AccessTokensPage from "./pages/AccessTokens";
import SecuritySettingsPage from "./pages/SecuritySettings";
import SignInPage from "./pages/SignIn";
import SignUpPage from "./pages/SignUp";
import VerifyTwoFactorPage from "./pages/VerifyTwoFactor";
import WorkspaceSettingsPage from "./pages/WorkspaceSettings";

const router = createBrowserRouter([
  { path: "/sign-in", element: <SignInPage /> },
  { path: "/sign-in/verify", element: <VerifyTwoFactorPage /> },
  { path: "/sign-up", element: <SignUpPage /> },
  { path: "/check-email", element: <CheckEmailPage /> },
  { path: "/email-verified", element: <EmailVerifiedPage /> },
  { path: "/forgot-password", element: <ForgotPasswordPage /> },
  { path: "/reset-password", element: <ResetPasswordPage /> },
  // Works signed in or out (see the page).
  { path: "/invite", element: <InvitePage /> },
  {
    path: "/",
    element: <DashboardLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "boards/:boardId", element: <BoardPage /> },
      { path: "settings/security", element: <SecuritySettingsPage /> },
      { path: "settings/tokens", element: <AccessTokensPage /> },
      { path: "settings/workspace", element: <WorkspaceSettingsPage /> },
    ],
  },
]);

export default router;
