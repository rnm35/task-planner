import {
  fromIsoDate,
  idSchema,
  taskDescriptionSchema,
  taskPrioritySchema,
  taskStatusSchema,
  taskTitleSchema,
  toIsoDate,
  type CreateTaskInput,
  type Task,
  type TaskDraft,
  type UpdateTaskBody,
} from "@taskplanner/shared";
import { z } from "zod";

/*
 * The task form's values and their conversion to the wire format. Field rules come from the
 * shared schemas, so the client rejects exactly what the server would. The one form-specific
 * field is the due date, held as a Date for the date picker and converted to "YYYY-MM-DD" with
 * the local-calendar helpers from packages/shared (so a due date never shifts by a day across timezones).
 */
export const taskFormSchema = z.object({
  title: taskTitleSchema,
  description: taskDescriptionSchema,
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  dueDate: z.date().nullable(),
  assigneeId: idSchema.nullable(),
});
export type TaskFormValues = z.infer<typeof taskFormSchema>;

export const EMPTY_TASK: TaskFormValues = {
  title: "",
  description: "",
  status: "todo",
  priority: "medium",
  dueDate: null,
  assigneeId: null,
};

export function taskToFormValues(task: Task): TaskFormValues {
  return {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate ? fromIsoDate(task.dueDate) : null,
    assigneeId: task.assigneeId,
  };
}

/** Form values from an AI draft (the person checks them before saving). */
export function draftToFormValues(draft: TaskDraft): TaskFormValues {
  return {
    title: draft.title,
    description: draft.description,
    status: draft.status,
    priority: draft.priority,
    dueDate: draft.dueDate ? fromIsoDate(draft.dueDate) : null,
    assigneeId: null,
  };
}

export function toCreateBody(values: TaskFormValues): CreateTaskInput {
  return { ...values, dueDate: values.dueDate ? toIsoDate(values.dueDate) : null };
}

/**
 * Only the changed fields become the PATCH body, so untouched fields are never overwritten. The
 * caller adds the task's `version`.
 */
export function toTaskPatch(changed: Partial<TaskFormValues>): Omit<UpdateTaskBody, "version"> {
  const { dueDate, ...rest } = changed;
  return dueDate === undefined ? rest : { ...rest, dueDate: dueDate ? toIsoDate(dueDate) : null };
}
