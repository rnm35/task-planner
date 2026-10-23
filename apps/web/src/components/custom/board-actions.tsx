import type { Board } from "@taskplanner/shared";
import { MoreVertical } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/api";
import { useBoardMutations } from "@/lib/queries";
import BoardNameField, { useBoardNameField } from "./board-name-field";

type ActionDialog = "rename" | "clear" | "delete";

/** The "⋮" menu on a board: rename, clear all tasks, delete. Each opens a confirmation dialog. */
export default function BoardActions({ board }: { board: Board }) {
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const close = () => setDialog(null);
  return (
    <Dialog open={dialog !== null} onOpenChange={(open) => !open && close()}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="outline" className="h-8 w-8">
            <MoreVertical className="h-3.5 w-3.5" />
            <span className="sr-only">Board actions</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[140px]">
          <DropdownMenuItem className="cursor-pointer" onSelect={() => setDialog("rename")}>
            Edit Board
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer" onSelect={() => setDialog("clear")}>
            Clear Board
          </DropdownMenuItem>
          <DropdownMenuItem
            className="cursor-pointer text-destructive-text focus:text-destructive-text"
            onSelect={() => setDialog("delete")}
          >
            Delete Board
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "rename" && <RenameBoard board={board} onDone={close} />}
      {dialog === "clear" && <ClearBoard board={board} onDone={close} />}
      {dialog === "delete" && <DeleteBoard board={board} />}
    </Dialog>
  );
}

function RenameBoard({ board, onDone }: { board: Board; onDone: () => void }) {
  const { rename } = useBoardMutations(board.workspaceId);
  const field = useBoardNameField(board.name);
  return (
    <DialogContent aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>Edit Board</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          const name = field.validate();
          if (name !== null) rename.mutate({ boardId: board.id, name }, { onSuccess: onDone });
        }}
      >
        <BoardNameField field={field} serverError={rename.error} />
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" className="text-white" disabled={rename.isPending}>
            Update
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ClearBoard({ board, onDone }: { board: Board; onDone: () => void }) {
  const { clear } = useBoardMutations(board.workspaceId);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Clear this Board?</DialogTitle>
        <DialogDescription>
          Are you sure you want to clear the <span className="font-bold">{board.name}</span> board?
          This action will remove all tasks and cannot be reversed.
        </DialogDescription>
      </DialogHeader>
      {clear.isError && (
        <p className="text-sm text-destructive-text">{errorMessage(clear.error)}</p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Cancel</Button>
        </DialogClose>
        <Button
          variant="destructive"
          disabled={clear.isPending}
          onClick={() => clear.mutate(board.id, { onSuccess: onDone })}
        >
          Clear
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function DeleteBoard({ board }: { board: Board }) {
  const navigate = useNavigate();
  const { remove } = useBoardMutations(board.workspaceId);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="text-destructive-text">Delete this Board?</DialogTitle>
        <DialogDescription>
          Are you sure you want to delete the{" "}
          <span className="font-bold dark:text-white">{board.name}</span> board? This action will
          remove all its tasks and cannot be reversed.
        </DialogDescription>
      </DialogHeader>
      {remove.isError && (
        <p className="text-sm text-destructive-text">{errorMessage(remove.error)}</p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="secondary">Cancel</Button>
        </DialogClose>
        <Button
          variant="destructive"
          disabled={remove.isPending}
          onClick={() => remove.mutate(board.id, { onSuccess: () => void navigate("/") })}
        >
          Delete
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
