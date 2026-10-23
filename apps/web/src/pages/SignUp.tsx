import { zodResolver } from "@hookform/resolvers/zod";
import { PASSWORD_MIN_LENGTH, signUpBodySchema, type SignUpBody } from "@taskplanner/shared";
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
import { Input } from "@/components/ui/input";
import { authClient, authErrorMessage, EMAIL_VERIFIED_PATH } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

export default function SignUpPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignUpBody>({
    // Same schema the server validates sign-up with.
    resolver: zodResolver(signUpBodySchema),
    defaultValues: { name: "", email: "", password: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    // No session yet: the server emails a confirmation link, which signs the user in. The
    // response is the same whether or not the address already has an account.
    const result = await authClient.signUp.email({ ...values, callbackURL: EMAIL_VERIFIED_PATH });
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    queryClient.clear();
    // Router state rather than a query string: an email address doesn't belong in URLs or logs.
    await navigate("/check-email", { replace: true, state: { email: values.email } });
  });

  return (
    <AuthLayout
      title="Create an account"
      description="You'll get your own workspace to start with."
    >
      <Form {...form}>
        <form onSubmit={(event) => void onSubmit(event)} className="space-y-4" noValidate>
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Name</FormLabel>
                <FormControl>
                  <Input autoComplete="name" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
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
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <p className="text-xs text-muted-foreground">
                  At least {PASSWORD_MIN_LENGTH} characters. A short phrase works well.
                </p>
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
            Create account
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            Already have an account?{" "}
            <Link
              to="/sign-in"
              className="font-medium text-link underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          </p>
        </form>
      </Form>
    </AuthLayout>
  );
}
