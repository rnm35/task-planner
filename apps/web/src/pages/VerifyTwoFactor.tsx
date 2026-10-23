import { recoveryCodeSchema, totpCodeSchema } from "@taskplanner/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient, authErrorMessage, isChallengeOver } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

/**
 * Second step of signing in when MFA is on. The password step left a signed, HttpOnly
 * `two_factor` cookie naming this pending challenge (valid 10 minutes, 5 attempts); a correct
 * authenticator or recovery code exchanges it for a real session.
 */
export default function VerifyTwoFactorPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"totp" | "recovery">("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [challengeOver, setChallengeOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = (mode === "totp" ? totpCodeSchema : recoveryCodeSchema).safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid code");
      return;
    }
    setError(null);
    setSubmitting(true);
    const result =
      mode === "totp"
        ? await authClient.twoFactor.verifyTotp({ code: parsed.data })
        : await authClient.twoFactor.verifyBackupCode({ code: parsed.data });
    setSubmitting(false);
    if (result.error) {
      setError(authErrorMessage(result.error));
      setChallengeOver(isChallengeOver(result.error));
      return;
    }
    queryClient.clear();
    await navigate("/", { replace: true });
  };

  const switchMode = () => {
    setMode(mode === "totp" ? "recovery" : "totp");
    setCode("");
    setError(null);
  };

  return (
    <AuthLayout
      title="Two-step verification"
      description={
        mode === "totp"
          ? "Enter the 6-digit code from your authenticator app."
          : "Enter one of the recovery codes you saved when you set up two-step verification. Each works once."
      }
    >
      <form onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
        <div className="space-y-2">
          <Label htmlFor="mfa-code">
            {mode === "totp" ? "Authentication code" : "Recovery code"}
          </Label>
          <Input
            id="mfa-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="one-time-code"
            inputMode={mode === "totp" ? "numeric" : "text"}
            placeholder={mode === "totp" ? "123456" : "abcde-12345"}
            autoFocus
            disabled={challengeOver}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "mfa-error" : undefined}
          />
        </div>
        {error && (
          <p id="mfa-error" role="alert" className="text-sm font-medium text-destructive-text">
            {error}
          </p>
        )}
        {challengeOver ? (
          <Button asChild className="w-full text-white">
            <Link to="/sign-in" replace>
              Back to sign in
            </Link>
          </Button>
        ) : (
          <Button type="submit" className="w-full text-white" disabled={submitting}>
            Verify
          </Button>
        )}
        <button
          type="button"
          onClick={switchMode}
          className="w-full text-center text-sm text-link underline-offset-4 hover:underline"
        >
          {mode === "totp" ? "Use a recovery code instead" : "Use your authenticator app instead"}
        </button>
      </form>
    </AuthLayout>
  );
}
