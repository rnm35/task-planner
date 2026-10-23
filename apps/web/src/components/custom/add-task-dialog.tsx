import { TASK_NOTE_MAX, toIsoDate } from "@taskplanner/shared";
import { useMutation } from "@tanstack/react-query";
import { CirclePlus, Sparkles } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/lib/api";
import { useFeatures, useTaskMutations } from "@/lib/queries";
import { draftToFormValues, EMPTY_TASK, toCreateBody, type TaskFormValues } from "@/lib/task-form";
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
  const ai = useFeatures().data?.ai ?? false;
  // The form is remounted with new starting values when a draft arrives (key changes).
  const [start, setStart] = useState<{ key: number; values: TaskFormValues }>({
    key: 0,
    values: EMPTY_TASK,
  });

  const submit = (values: TaskFormValues) => {
    create.mutate({ boardId, body: toCreateBody(values) }, { onSuccess: () => setOpen(false) });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          create.reset();
          setStart({ key: 0, values: EMPTY_TASK });
        }
      }}
    >
      <DialogTrigger asChild>
        <Button className="flex items-center gap-x-1 text-white" disabled={disabled}>
          <CirclePlus className="h-5 w-5" />
          Add New Task
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto sm:max-w-[425px]"
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle>Add New Task</DialogTitle>
        </DialogHeader>
        {open && ai && (
          <DescribeTask
            boardId={boardId}
            onDraft={(values) => setStart((current) => ({ key: current.key + 1, values }))}
          />
        )}
        {/* Mounted only while open, so each opening starts from an empty form. */}
        {open && (
          <TaskForm
            key={start.key}
            defaultValues={start.values}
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

/**
 * "Describe it": a sentence becomes a filled-in form (nothing is saved until the person
 * presses Add). `today` is sent in local time, so "tomorrow" means tomorrow where they are.
 */
function DescribeTask({
  boardId,
  onDraft,
}: {
  boardId: string;
  onDraft: (values: TaskFormValues) => void;
}) {
  const inputId = useId();
  const [text, setText] = useState("");
  const draft = useMutation({
    mutationFn: () => api.draftTask(boardId, { text, today: toIsoDate(new Date()) }),
    onSuccess: (result) => onDraft(draftToFormValues(result.draft)),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim()) draft.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-2 rounded-md border border-dashed p-3">
      <label htmlFor={inputId} className="flex items-center gap-1 text-sm font-medium">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        Describe it
      </label>
      <div className="flex gap-2">
        <Input
          id={inputId}
          value={text}
          onChange={(event) => setText(event.target.value)}
          maxLength={TASK_NOTE_MAX}
          placeholder="Submit the report next Friday, high priority"
        />
        <Button type="submit" variant="secondary" disabled={!text.trim() || draft.isPending}>
          {draft.isPending ? "Reading…" : "Fill in"}
        </Button>
      </div>
      {draft.isError && (
        <p role="alert" className="text-sm text-destructive-text">
          {errorMessage(draft.error)}
        </p>
      )}
      {draft.isSuccess && (
        <p role="status" className="text-xs text-muted-foreground">
          Filled in below. Check it, then add the task.
        </p>
      )}
    </form>
  );
}
