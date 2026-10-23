import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { authClient, authErrorMessage } from "@/lib/auth-client";

/**
 * "Try the demo": the server creates a throwaway account with sample boards and signs this
 * browser in to it (POST /api/auth/demo/start). No form, no email.
 */
export default function TryDemoButton() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setPending(true);
    setError(null);
    const result = await authClient.$fetch("/demo/start", { method: "POST" });
    setPending(false);
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    // Whoever was signed in before, the cached data was theirs.
    queryClient.clear();
    await navigate("/", { replace: true });
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={pending}
        onClick={() => void start()}
      >
        {pending ? "Setting up your demo…" : "Try the demo, no sign-up"}
      </Button>
      {error && (
        <p role="alert" className="text-center text-sm font-medium text-destructive-text">
          {error}
        </p>
      )}
    </div>
  );
}
