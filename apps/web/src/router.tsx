import { createBrowserRouter } from "react-router";
import DashboardLayout from "./layouts/DashboardLayout";
import BoardPage from "./pages/Board";
import HomePage from "./pages/Home";
import SignInPage from "./pages/SignIn";
import SignUpPage from "./pages/SignUp";

const router = createBrowserRouter([
  { path: "/sign-in", element: <SignInPage /> },
  { path: "/sign-up", element: <SignUpPage /> },
  {
    path: "/",
    element: <DashboardLayout />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "boards/:boardId", element: <BoardPage /> },
    ],
  },
]);

export default router;
