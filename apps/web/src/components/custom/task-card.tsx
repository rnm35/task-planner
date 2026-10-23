import { fromIsoDate, type Task } from "@taskplanner/shared";
import { format } from "date-fns";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api";
import { useTaskMutations } from "@/lib/queries";
import { taskToFormValues, toTaskPatch, type TaskFormValues } from "@/lib/task-form";
import TaskForm from "./task-form";

const PRIORITY_BADGE: Record<Task["priority"], string> = {
  low: "bg-yellow-300 hover:bg-yellow-400",
  medium: "bg-pink-300 hover:bg-pink-400",
  high: "bg-green-300 hover:bg-green-400",
};

/** A task in a column or the calendar list. Click to edit; the edit sends only changed fields. */
export default function TaskCard({ task, readOnly = false }: { task: Task; readOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const { update, remove } = useTaskMutations();

  const save = (_values: TaskFormValues, changed: Partial<TaskFormValues>) => {
    if (Object.keys(changed).length === 0) {
      setOpen(false);
      return;
    }
    update.mutate(
      { taskId: task.id, patch: toTaskPatch(changed) },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) update.reset();
      }}
    >
      <DialogTrigger className="w-full">
        <Card className="w-full cursor-pointer bg-secondary text-start">
          <CardHeader>
            <CardTitle className="capitalize">{task.title}</CardTitle>
            <CardDescription className="flex items-center gap-2">
              <Badge className={PRIORITY_BADGE[task.priority]}>{task.priority}</Badge>
              {task.dueDate && <span>Due {format(fromIsoDate(task.dueDate), "d MMM yyyy")}</span>}
            </CardDescription>
          </CardHeader>
        </Card>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[425px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{task.title}</DialogTitle>
        </DialogHeader>
        {open && (
          <TaskForm
            defaultValues={taskToFormValues(task)}
            submitLabel="UPDATE"
            pending={update.isPending}
            error={update.error}
            onSubmit={save}
            readOnly={readOnly}
            secondaryAction={
              <DeleteTaskButton task={task} onDeleted={() => setOpen(false)} remove={remove} />
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeleteTaskButton({
  task,
  onDeleted,
  remove,
}: {
  task: Task;
  onDeleted: () => void;
  remove: ReturnType<typeof useTaskMutations>["remove"];
}) {
  return (
    <Dialog onOpenChange={(next) => !next && remove.reset()}>
      <DialogTrigger asChild>
        <Button variant="destructive" type="button" size="icon">
          <Trash2 />
          <span className="sr-only">Delete task</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this task?</DialogTitle>
          <DialogDescription>
            &ldquo;{task.title}&rdquo; will be permanently deleted. This action cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {remove.isError && <p className="text-sm text-destructive">{errorMessage(remove.error)}</p>}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => remove.mutate(task.id, { onSuccess: onDeleted })}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
