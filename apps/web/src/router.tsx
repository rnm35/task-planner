import { createBrowserRouter } from "react-router";
import DashboardLayout from "./layouts/DashboardLayout";
import BoardPage from "./pages/Board";
import HomePage from "./pages/Home";

const router = createBrowserRouter([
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
