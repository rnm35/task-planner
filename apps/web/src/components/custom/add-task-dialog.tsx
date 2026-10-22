import { CirclePlus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useTaskMutations } from "@/lib/queries";
import { EMPTY_TASK, toCreateBody, type TaskFormValues } from "@/lib/task-form";
import TaskForm from "./task-form";

export default function AddTaskDialog({
  boardId,
  disabled,
}: {
  boardId: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { create } = useTaskMutations();

  const submit = (values: TaskFormValues) => {
    create.mutate({ boardId, body: toCreateBody(values) }, { onSuccess: () => setOpen(false) });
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
        <Button className="flex items-center gap-x-1 text-white" disabled={disabled}>
          <CirclePlus className="h-5 w-5" />
          Add New Task
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Add New Task</DialogTitle>
        </DialogHeader>
        {/* Mounted only while open, so each opening starts from an empty form. */}
        {open && (
          <TaskForm
            defaultValues={EMPTY_TASK}
            submitLabel="Add New Task"
            pending={create.isPending}
            error={create.error}
            onSubmit={submit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
