import { CalendarCheck } from "lucide-react";
import { NavLink } from "react-router";
import { useBoards, useCurrentWorkspace } from "@/lib/queries";
import { errorMessage } from "@/lib/api";

/** Board links, shared by the desktop sidebar and the mobile navigation sheet. */
export default function BoardNav({ onNavigate }: { onNavigate?: () => void }) {
  const { workspace } = useCurrentWorkspace();
  const boards = useBoards(workspace?.id);

  if (boards.isError) {
    return <p className="px-3 text-sm text-destructive-text">{errorMessage(boards.error)}</p>;
  }
  return (
    <>
      {boards.data?.map((board) => (
        <NavLink
          key={board.id}
          to={`/boards/${board.id}`}
          onClick={onNavigate}
          className="my-1 flex items-center gap-3 rounded-lg px-3 py-2 capitalize transition-all hover:bg-primary hover:text-white"
        >
          <CalendarCheck className="h-4 w-4" />
          {board.name}
        </NavLink>
      ))}
    </>
  );
}
