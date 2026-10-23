import { boardNameSchema } from "@taskplanner/shared";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api";

/** A board-name input validated with the same Zod schema the API uses. */
// eslint-disable-next-line react-refresh/only-export-components -- hook belongs to this field
export function useBoardNameField(initial: string) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return {
    value,
    error,
    onChange: (next: string) => {
      setValue(next);
      setError(null);
    },
    reset: (next: string) => {
      setValue(next);
      setError(null);
    },
    /** The parsed (trimmed) name, or null after showing the validation message. */
    validate: (): string | null => {
      const result = boardNameSchema.safeParse(value);
      if (result.success) return result.data;
      setError(result.error.issues[0]?.message ?? "Invalid name");
      return null;
    },
  };
}

export default function BoardNameField({
  field,
  serverError,
}: {
  field: ReturnType<typeof useBoardNameField>;
  serverError: unknown;
}) {
  const message = field.error ?? (serverError ? errorMessage(serverError) : null);
  return (
    <div>
      <Label htmlFor="board-name">Board Name</Label>
      <Input
        id="board-name"
        value={field.value}
        onChange={(event) => field.onChange(event.target.value)}
        placeholder="i.e Web Development"
        className="col-span-3 mt-3"
        aria-invalid={Boolean(message)}
        aria-describedby={message ? "board-name-error" : undefined}
      />
      {message && (
        <p id="board-name-error" className="mt-2 text-sm font-medium text-destructive-text">
          {message}
        </p>
      )}
    </div>
  );
}
