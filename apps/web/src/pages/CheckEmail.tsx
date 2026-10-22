import { emailSchema } from "@taskplanner/shared";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { authClient, authErrorMessage, EMAIL_VERIFIED_PATH } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

/** After sign-up: the account exists but has no session until the emailed link is clicked. */
export default function CheckEmailPage() {
  const location = useLocation();
  const state: unknown = location.state;
  const parsed = emailSchema.safeParse(
    typeof state === "object" && state !== null && "email" in state ? state.email : undefined,
  );
  const email = parsed.success ? parsed.data : null;
  const [status, setStatus] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const resend = async () => {
    if (!email) return;
    setSending(true);
    const result = await authClient.sendVerificationEmail({
      email,
      callbackURL: EMAIL_VERIFIED_PATH,
    });
    setSending(false);
    setStatus(result.error ? authErrorMessage(result.error) : "We've sent another link.");
  };

  return (
    <AuthLayout
      title="Check your email"
      description="One more step before you can start using Task Planner."
    >
      <div className="space-y-4 text-sm">
        <p>
          We&apos;ve sent a confirmation link to{" "}
          {email ? <span className="font-semibold">{email}</span> : "your email address"}. Click it
          to finish creating your account. The link expires in 1 hour.
        </p>
        <p className="text-muted-foreground">
          Nothing there? Check your spam folder. If you already had an account with this address,
          we&apos;ve sent you a sign-in reminder instead.
        </p>
        {status && <p role="status">{status}</p>}
        <div className="flex flex-wrap gap-2">
          {email && (
            <Button variant="outline" onClick={() => void resend()} disabled={sending}>
              Send the link again
            </Button>
          )}
          <Button asChild variant="ghost">
            <Link to="/sign-in">Back to sign in</Link>
          </Button>
        </div>
      </div>
    </AuthLayout>
  );
}
