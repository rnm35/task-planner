import { createBrowserRouter } from "react-router";
import DashboardLayout from "./layouts/DashboardLayout";
import BoardPage from "./pages/Board";
import HomePage from "./pages/Home";
import SecuritySettingsPage from "./pages/SecuritySettings";
import SignInPage from "./pages/SignIn";
import SignUpPage from "./pages/SignUp";
import VerifyTwoFactorPage from "./pages/VerifyTwoFactor";

const router = createBrowserRouter([
  { path: "/sign-in", element: <SignInPage /> },
  { path: "/sign-in/verify", element: <VerifyTwoFactorPage /> },
  { path: "/sign-up", element: <SignUpPage /> },
  {
    path: "/",
    element: <DashboardLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "boards/:boardId", element: <BoardPage /> },
      { path: "settings/security", element: <SecuritySettingsPage /> },
    ],
  },
]);

export default router;
