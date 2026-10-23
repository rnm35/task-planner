import { CalendarCheck2 } from "lucide-react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { useBoards, useCurrentWorkspace } from "@/lib/queries";
import BoardNav from "./board-nav";
import NewBoardDialog from "./new-board-dialog";
import WorkspaceSwitcher from "./workspace-switcher";

export default function Sidebar() {
  const { workspace } = useCurrentWorkspace();
  const boards = useBoards(workspace?.id);
  return (
    <div className="hidden border-r bg-muted/40 md:block">
      <div className="flex h-full max-h-screen flex-col gap-2">
        <div className="flex h-14 items-center border-b px-4 lg:h-[60px] lg:px-6">
          <Link to="/" className="flex items-center gap-2 font-semibold">
            <CalendarCheck2 className="h-6 w-6" />
            <span>Task Planner</span>
          </Link>
        </div>
        <div className="flex-1">
          <nav className="grid items-start px-2 text-sm font-medium lg:px-4">
            <div className="mt-3">
              <WorkspaceSwitcher />
            </div>
            <Badge variant="secondary" className="my-3 px-4 py-2">
              <div className="mr-2 h-4 w-4 rounded-full bg-yellow-500"></div>
              Total Boards ({boards.data?.length ?? 0})
            </Badge>
            <BoardNav />
            <NewBoardDialog />
          </nav>
        </div>
      </div>
    </div>
  );
}
