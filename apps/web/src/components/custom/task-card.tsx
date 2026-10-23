import { fromIsoDate, type Task } from "@taskplanner/shared";
import { format } from "date-fns";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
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
import { initials } from "@/lib/people";
import { useTaskMutations, useWorkspaceMembers } from "@/lib/queries";
import { taskToFormValues, toTaskPatch, type TaskFormValues } from "@/lib/task-form";
import TaskComments from "./task-comments";
import TaskForm from "./task-form";

// Pastel badges need dark text in both themes (the default light text is ~1.7:1 on them).
const PRIORITY_BADGE: Record<Task["priority"], string> = {
  low: "bg-yellow-300 text-slate-900 hover:bg-yellow-400",
  medium: "bg-pink-300 text-slate-900 hover:bg-pink-400",
  high: "bg-green-300 text-slate-900 hover:bg-green-400",
};

/**
 * A task in a column or the calendar list. Click to edit; the edit sends only changed fields.
 * On a board, `dragHandle` is the drag-and-drop handle: a separate button next to the card, so
 * clicking (or pressing Enter on) the card still opens it, and Space on the handle picks it up.
 */
export default function TaskCard({
  task,
  readOnly = false,
  dragHandle,
}: {
  task: Task;
  readOnly?: boolean;
  dragHandle?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { update, remove } = useTaskMutations();
  const assignee = useWorkspaceMembers().find((member) => member.userId === task.assigneeId);

  const save = (_values: TaskFormValues, changed: Partial<TaskFormValues>) => {
    if (Object.keys(changed).length === 0) {
      setOpen(false);
      return;
    }
    update.mutate(
      // The version this form was opened with: if someone else saved in the meantime, the
      // server refuses (409) rather than silently overwriting their change.
      { taskId: task.id, patch: { version: task.version, ...toTaskPatch(changed) } },
      { onSuccess: () => setOpen(false) },
    );
  };

  return (
    <div className="relative">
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
              <CardTitle className={dragHandle ? "pr-8 capitalize" : "capitalize"}>
                {task.title}
              </CardTitle>
              <CardDescription className="flex items-center gap-2">
                <Badge className={PRIORITY_BADGE[task.priority]}>{task.priority}</Badge>
                {task.dueDate && <span>Due {format(fromIsoDate(task.dueDate), "d MMM yyyy")}</span>}
                {assignee && (
                  <span
                    title={`Assigned to ${assignee.displayName}`}
                    className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-[0.6rem] font-semibold text-white"
                  >
                    <span aria-hidden="true">{initials(assignee.displayName)}</span>
                    <span className="sr-only">Assigned to {assignee.displayName}</span>
                  </span>
                )}
              </CardDescription>
            </CardHeader>
          </Card>
        </DialogTrigger>
        <DialogContent
          className="max-h-[90vh] overflow-y-auto sm:max-w-[425px]"
          aria-describedby={undefined}
        >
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
          {open && <TaskComments taskId={task.id} />}
        </DialogContent>
      </Dialog>
      {dragHandle && <div className="absolute right-2 top-2">{dragHandle}</div>}
    </div>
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
            onClick={() => remove.mutate(task.id, { onSuccess: onDeleted })}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
