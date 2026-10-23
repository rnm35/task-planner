import { inviteTokenBodySchema } from "@taskplanner/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { api, ApiError, errorMessage } from "@/lib/api";
import { queryKeys } from "@/lib/queries";
import {
  clearPendingInvite,
  peekPendingInvite,
  rememberPendingInvite,
  selectWorkspace,
} from "@/lib/workspace-selection";
import AuthLayout from "./auth-layout";

const ROLE_LABELS = { editor: "an editor", viewer: "a viewer" } as const;

/**
 * Opened from an invite link: /invite#<token>. The token is in the fragment, so it was never
 * sent to any server; this page reads it, removes it from the address bar, and POSTs it.
 * Signed out? The token is remembered for this tab and the user comes back here after signing
 * in (or signing up and confirming their email).
 */
export default function InvitePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Read without side effects (render code may run twice); tidy the URL in an effect.
  const [token] = useState(() => window.location.hash.slice(1) || peekPendingInvite() || "");
  const valid = inviteTokenBodySchema.safeParse({ token }).success;

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, "", "/invite");
  }, []);

  const preview = useQuery({
    queryKey: ["invite-preview", token],
    queryFn: () => api.previewInvite(token),
    enabled: valid,
    retry: false,
  });
  const unauthenticated = preview.error instanceof ApiError && preview.error.status === 401;

  useEffect(() => {
    if (unauthenticated) rememberPendingInvite(token);
    else if (preview.isSuccess || preview.isError) clearPendingInvite();
  }, [unauthenticated, preview.isSuccess, preview.isError, token]);

  const accept = useMutation({
    mutationFn: () => api.acceptInvite(token),
    onSuccess: async (workspace) => {
      clearPendingInvite();
      await queryClient.invalidateQueries({ queryKey: queryKeys.me });
      selectWorkspace(workspace.id);
      await navigate("/", { replace: true });
    },
  });

  if (!valid) {
    return (
      <Message
        title="Invite link incomplete"
        text="Open the full link you were sent, or ask for a new one."
      />
    );
  }
  if (unauthenticated) {
    return (
      <AuthLayout title="You've been invited" description="Sign in or create an account to accept.">
        <div className="flex flex-col gap-2">
          <Button asChild className="text-white">
            <Link to="/sign-in">Sign in</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/sign-up">Create an account</Link>
          </Button>
        </div>
      </AuthLayout>
    );
  }
  if (preview.isError) {
    const notFound = preview.error instanceof ApiError && preview.error.status === 404;
    return (
      <Message
        title="This invite can't be used"
        text={
          notFound
            ? "It has expired, been used already, or been revoked. Ask whoever invited you for a new link."
            : errorMessage(preview.error)
        }
      />
    );
  }
  if (!preview.data) return null;

  const invite = preview.data;
  if (invite.alreadyMember) {
    return (
      <Message
        title={`You're already in ${invite.workspaceName}`}
        text="This invite was probably meant for someone else; it's still unused."
      />
    );
  }
  return (
    <AuthLayout
      title={`Join ${invite.workspaceName}`}
      description={`${invite.invitedByName ?? "Someone"} invited you as ${ROLE_LABELS[invite.role]}. The invite expires ${new Date(invite.expiresAt).toLocaleDateString()}.`}
    >
      {accept.isError && (
        <p role="alert" className="mb-3 text-sm font-medium text-destructive-text">
          {errorMessage(accept.error)}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Button className="text-white" disabled={accept.isPending} onClick={() => accept.mutate()}>
          Accept invite
        </Button>
        <Button asChild variant="ghost">
          <Link to="/">Not now</Link>
        </Button>
      </div>
    </AuthLayout>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <AuthLayout title={title} description={text}>
      <Button asChild variant="outline" className="w-full">
        <Link to="/">Go to your boards</Link>
      </Button>
    </AuthLayout>
  );
}
