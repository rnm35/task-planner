import { zodResolver } from "@hookform/resolvers/zod";
import {
  PASSWORD_MIN_LENGTH,
  resetPasswordFormSchema,
  type ResetPasswordForm,
} from "@taskplanner/shared";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

/**
 * The emailed link checks the token and redirects here with `?token=...` (or `?error=...`).
 * The token is kept in memory and removed from the address bar straight away, so it doesn't sit
 * in browser history or leak in a Referer header.
 */
export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token] = useState(() => params.get("token"));
  const linkError = params.get("error");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ResetPasswordForm>({
    resolver: zodResolver(resetPasswordFormSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  useEffect(() => {
    if (params.has("token")) void navigate("/reset-password", { replace: true });
  }, [params, navigate]);

  const onSubmit = form.handleSubmit(async ({ password }) => {
    if (!token) return;
    setError(null);
    const result = await authClient.resetPassword({ newPassword: password, token });
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    setDone(true);
  });

  if (done) {
    return (
      <AuthLayout title="Password changed" description="You've been signed out everywhere.">
        <p className="mb-4 text-sm">
          Sign in with your new password. If you use two-step verification, you&apos;ll still need
          your authenticator app.
        </p>
        <Button asChild className="w-full text-white">
          <Link to="/sign-in" replace>
            Sign in
          </Link>
        </Button>
      </AuthLayout>
    );
  }

  if (linkError || !token) {
    return (
      <AuthLayout
        title="That link didn't work"
        description={
          linkError
            ? authErrorMessage({ code: linkError, status: 400 })
            : "This page needs the link from your email."
        }
      >
        <p className="mb-4 text-sm">Reset links work once and expire after 1 hour.</p>
        <Button asChild className="w-full text-white">
          <Link to="/forgot-password" replace>
            Send a new link
          </Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password" description="This will sign you out everywhere.">
      <Form {...form}>
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>New password</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <p className="text-xs text-muted-foreground">
                  At least {PASSWORD_MIN_LENGTH} characters. A short phrase works well.
                </p>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="confirmPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Confirm new password</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {error && (
            <p role="alert" className="text-sm font-medium text-destructive-text">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="w-full text-white"
            disabled={form.formState.isSubmitting}
          >
            Change password
          </Button>
        </form>
      </Form>
    </AuthLayout>
  );
}
