import { zodResolver } from "@hookform/resolvers/zod";
import { signInBodySchema, type SignInBody } from "@taskplanner/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import TryDemoButton from "@/components/custom/try-demo-button";
import { Input } from "@/components/ui/input";
import { authClient, authErrorMessage, EMAIL_VERIFIED_PATH } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

export default function SignInPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignInBody>({
    resolver: zodResolver(signInBodySchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    // If the address is unconfirmed, the server emails a fresh link to the confirmation page.
    const result = await authClient.signIn.email({ ...values, callbackURL: EMAIL_VERIFIED_PATH });
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    // MFA is on: the password was right, but no session exists yet. The server set a short-lived
    // challenge cookie; the next page asks for the authenticator code.
    if ("twoFactorRedirect" in result.data && result.data.twoFactorRedirect) {
      await navigate("/sign-in/verify", { replace: true });
      return;
    }
    // A different user may have been signed in before: drop every cached query.
    queryClient.clear();
    await navigate("/", { replace: true });
  });

  return (
    <AuthLayout title="Sign in" description="Welcome back. Sign in to see your boards.">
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
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Password</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="current-password" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          {error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="w-full text-white"
            disabled={form.formState.isSubmitting}
          >
            Sign in
          </Button>
          <p className="text-center text-sm">
            <Link to="/forgot-password" className="text-primary underline-offset-4 hover:underline">
              Forgot your password?
            </Link>
          </p>
          <p className="text-center text-sm text-muted-foreground">
            New here?{" "}
            <Link
              to="/sign-up"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Create an account
            </Link>
          </p>
        </form>
      </Form>
      <div className="my-4 flex items-center gap-3 text-xs uppercase text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      <TryDemoButton />
    </AuthLayout>
  );
}
