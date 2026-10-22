import { LoaderCircle, Plus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useBoardMutations, useCurrentWorkspace } from "@/lib/queries";
import BoardNameField, { useBoardNameField } from "./board-name-field";

export default function NewBoardDialog() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { workspace } = useCurrentWorkspace();
  const { create } = useBoardMutations(workspace?.id);
  const field = useBoardNameField("");

  const submit = () => {
    const name = field.validate();
    if (name === null) return;
    create.mutate(name, {
      onSuccess: (board) => {
        setOpen(false);
        field.reset("");
        void navigate(`/boards/${board.id}`);
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) create.reset();
      }}
    >
      <DialogTrigger asChild>
        <button
          disabled={!workspace || workspace.role === "viewer"}
          className="mt-3 flex items-center gap-3 rounded-lg bg-primary px-3 py-2 capitalize text-white transition-all disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Create New Board
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>Add new board</DialogTitle>
          <DialogDescription>Create a new board in this workspace.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className="space-y-4"
        >
          <BoardNameField field={field} serverError={create.error} />
          <DialogFooter>
            <Button type="submit" className="text-white" disabled={create.isPending}>
              {create.isPending && <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />}
              Create New Board
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
