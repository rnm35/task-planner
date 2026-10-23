import { zodResolver } from "@hookform/resolvers/zod";
import { forgotPasswordBodySchema, type ForgotPasswordBody } from "@taskplanner/shared";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router";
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
import { authClient, authErrorMessage, RESET_PASSWORD_PATH } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

/**
 * Asks for a reset link. The server answers the same way whether or not the address has an
 * account, so this page always shows the same confirmation.
 */
export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<ForgotPasswordBody>({
    resolver: zodResolver(forgotPasswordBodySchema),
    defaultValues: { email: "" },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setError(null);
    const result = await authClient.requestPasswordReset({
      email,
      redirectTo: RESET_PASSWORD_PATH,
    });
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    setSent(true);
  });

  if (sent) {
    return (
      <AuthLayout title="Check your email" description="Password reset">
        <p className="mb-4 text-sm">
          If there&apos;s an account for that address, we&apos;ve sent it a link to choose a new
          password. The link works once and expires in 1 hour.
        </p>
        <Button asChild variant="outline" className="w-full">
          <Link to="/sign-in">Back to sign in</Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Forgot your password?"
      description="Enter your email address and we'll send you a link to reset it."
    >
      <Form {...form}>
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Email</FormLabel>
                <FormControl>
                  <Input type="email" autoComplete="email" {...field} />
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
            Send reset link
          </Button>
          <p className="text-center text-sm">
            <Link to="/sign-in" className="text-link underline-offset-4 hover:underline">
              Back to sign in
            </Link>
          </p>
        </form>
      </Form>
    </AuthLayout>
  );
}
