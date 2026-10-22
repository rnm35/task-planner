import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/components/ui/button";
import { authErrorMessage } from "@/lib/auth-client";
import AuthLayout from "./auth-layout";

/**
 * Where the confirmation link lands. On success the server has already marked the address as
 * confirmed and (the first time) set a session cookie; on failure it adds `?error=CODE`.
 */
export default function EmailVerifiedPage() {
  const [params] = useSearchParams();
  const error = params.get("error");
  const queryClient = useQueryClient();

  // Whoever was cached before (nobody, or another user) is stale now.
  useEffect(() => {
    if (!error) queryClient.clear();
  }, [error, queryClient]);

  if (error) {
    return (
      <AuthLayout
        title="That link didn't work"
        description={authErrorMessage({ code: error, status: 400 })}
      >
        <p className="mb-4 text-sm">
          Sign in with your email and password and we&apos;ll send you a new link.
        </p>
        <Button asChild className="w-full text-white">
          <Link to="/sign-in" replace>
            Sign in
          </Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Email confirmed" description="Thanks! Your account is ready.">
      <Button asChild className="w-full text-white">
        <Link to="/" replace>
          Go to your boards
        </Link>
      </Button>
    </AuthLayout>
  );
}
