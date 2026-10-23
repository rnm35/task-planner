import { zodResolver } from "@hookform/resolvers/zod";
import { format } from "date-fns";
import { CalendarIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api";
import { taskFormSchema, type TaskFormValues } from "@/lib/task-form";
import { useWorkspaceMembers } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** Radix Select can't hold an empty value, so "nobody" needs a stand-in. */
const UNASSIGNED = "unassigned";

/** One form for creating and editing tasks (values and conversions live in lib/task-form). */
export default function TaskForm({
  defaultValues,
  submitLabel,
  pending,
  error,
  onSubmit,
  secondaryAction,
  readOnly = false,
}: {
  defaultValues: TaskFormValues;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  /** `changed` lists the fields the user edited, so edits can be sent as a minimal PATCH. */
  onSubmit: (values: TaskFormValues, changed: Partial<TaskFormValues>) => void;
  secondaryAction?: ReactNode;
  /** View-only (e.g. for viewers): fields disabled, no save button. */
  readOnly?: boolean;
}) {
  const form = useForm<TaskFormValues>({ resolver: zodResolver(taskFormSchema), defaultValues });
  const [pickerOpen, setPickerOpen] = useState(false);
  const members = useWorkspaceMembers();

  const handleSubmit = form.handleSubmit((values) => {
    const dirty = form.formState.dirtyFields;
    const changed = Object.fromEntries(
      (Object.keys(values) as Array<keyof TaskFormValues>)
        .filter((key) => dirty[key])
        .map((key) => [key, values[key]]),
    ) as Partial<TaskFormValues>;
    onSubmit(values, changed);
  });

  return (
    <Form {...form}>
      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3">
        <fieldset disabled={readOnly} className="space-y-3">
          <FormField
            control={form.control}
            name="title"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Title</FormLabel>
                <FormControl>
                  <Input placeholder="i.e Create a website" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="description"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Description</FormLabel>
                <FormControl>
                  <Textarea placeholder="Write description" className="resize-none" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="status"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Status</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select status" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="todo">Todo</SelectItem>
                    <SelectItem value="inprogress">In Progress</SelectItem>
                    <SelectItem value="done">Done</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="priority"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Priority</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select priority" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="assigneeId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Assignee</FormLabel>
                <Select
                  onValueChange={(value) => field.onChange(value === UNASSIGNED ? null : value)}
                  value={field.value ?? UNASSIGNED}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Unassigned" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
                    {members.map((member) => (
                      <SelectItem key={member.userId} value={member.userId}>
                        {member.displayName}
                      </SelectItem>
                    ))}
                    {/* Assigned to someone no longer in the list (it may be refetching). */}
                    {field.value && !members.some((m) => m.userId === field.value) && (
                      <SelectItem value={field.value}>Former member</SelectItem>
                    )}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="dueDate"
            render={({ field }) => (
              <FormItem className="flex flex-col">
                <FormLabel>Due Date</FormLabel>
                <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
                  <PopoverTrigger asChild>
                    <FormControl>
                      <Button
                        type="button"
                        variant="outline"
                        className={cn(
                          "pl-3 text-left font-normal",
                          !field.value && "text-muted-foreground",
                        )}
                      >
                        {field.value ? format(field.value, "PPP") : <span>No due date</span>}
                        <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
                      </Button>
                    </FormControl>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={field.value ?? undefined}
                      defaultMonth={field.value ?? undefined}
                      onSelect={(date) => {
                        field.onChange(date ?? null);
                        setPickerOpen(false);
                      }}
                      autoFocus
                    />
                    {field.value && (
                      <div className="border-t p-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="w-full"
                          onClick={() => {
                            field.onChange(null);
                            setPickerOpen(false);
                          }}
                        >
                          Clear due date
                        </Button>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>
        {error ? (
          <p className="text-sm font-medium text-destructive-text">{errorMessage(error)}</p>
        ) : null}
        {!readOnly && (
          <div className="flex justify-end gap-2 pt-3">
            {secondaryAction}
            <Button type="submit" className="text-white" disabled={pending}>
              {submitLabel}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
