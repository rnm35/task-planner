import { CalendarCheck, CalendarCheck2 } from "lucide-react";
import { Link, NavLink } from "react-router-dom";
import NewDashboardDialog from "./new-dashboard-dialog";
import { useQuery } from "@tanstack/react-query";
import { getBoards } from "@/http/api";
import { Badge } from "../ui/badge";

const Sidebar = () => {
  const { data } = useQuery({
    queryKey: ["boards"],
    queryFn: getBoards,
    staleTime: "300000",
  });
  return (
    <div className="hidden border-r bg-muted/40 md:block">
      <div className="flex h-full max-h-screen flex-col gap-2">
        <div className="flex h-14 items-center border-b px-4 lg:h-[60px] lg:px-6">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <CalendarCheck2 className="h-6 w-6" />
            <span className="">Task Planner</span>
          </Link>
        </div>
        <div className="flex-1">
          <nav className="grid items-start px-2 text-sm font-medium lg:px-4">
            <Badge variant="secondary" className="px-4 py-2 my-3">
              <div className="h-4 w-4 rounded-full bg-yellow-500 mr-2"></div>
              Total Boards ({data?.data?.total})
            </Badge>
            {data?.data?.boards.map((board) => {
              return (
                <NavLink
                  key={board.id}
                  to={`/${board.id}`}
                  className="flex hover:bg-primary items-center gap-3 rounded-lg px-3 py-2  transition-all my-1 hover:text-white capitalize"
                >
                  <CalendarCheck className="h-4 w-4" />
                  {board.name}
                </NavLink>
              );
            })}

            {/* ADD DASHBOARD  */}
            <NewDashboardDialog />
          </nav>
        </div>
      </div>
    </div>
  );
};

export default Sidebar;
