import {
  INVITE_TTL_DAYS,
  workspaceNameSchema,
  type CreatedInvite,
  type InviteRole,
  type Member,
  type WorkspaceRole,
} from "@taskplanner/shared";
import { useState } from "react";
import { useNavigate } from "react-router";
import AppHeader from "@/components/custom/app-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorMessage } from "@/lib/api";
import {
  useCurrentWorkspace,
  useInvites,
  useMe,
  useMembers,
  useWorkspaceMutations,
} from "@/lib/queries";

const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Owner",
  editor: "Editor",
  viewer: "Viewer",
};
const ROLE_HELP: Record<WorkspaceRole, string> = {
  owner: "Everything, including members, invites and deleting the workspace",
  editor: "Create, edit and delete boards and tasks",
  viewer: "See boards and tasks, but not change them",
};

/**
 * Settings for the current workspace. Everyone sees the members; only owners can rename,
 * invite, change roles, remove people or delete. The page hides what the caller can't do, but
 * the API is what enforces it.
 */
export default function WorkspaceSettingsPage() {
  const { workspace, can } = useCurrentWorkspace();
  if (!workspace) return null;
  const isOwner = can("manage");
  return (
    <div className="flex flex-col">
      <AppHeader title="Workspace settings" />
      <main className="flex max-w-3xl flex-col gap-4 p-4 lg:p-6">
        <GeneralSection
          key={workspace.id}
          workspaceId={workspace.id}
          name={workspace.name}
          isOwner={isOwner}
        />
        <MembersSection workspaceId={workspace.id} isOwner={isOwner} />
        {isOwner && <InvitesSection workspaceId={workspace.id} />}
        {isOwner && <DangerSection workspaceId={workspace.id} name={workspace.name} />}
      </main>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg sm:text-lg lg:text-xl">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <div className="space-y-4 p-4 pt-0 lg:p-6 lg:pt-0">{children}</div>
    </Card>
  );
}

function ErrorText({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm font-medium text-destructive-text">
      {errorMessage(error)}
    </p>
  );
}

function GeneralSection({
  workspaceId,
  name,
  isOwner,
}: {
  workspaceId: string;
  name: string;
  isOwner: boolean;
}) {
  const { rename } = useWorkspaceMutations(workspaceId);
  const [value, setValue] = useState(name);
  const [invalid, setInvalid] = useState<string | null>(null);
  return (
    <Section title="General">
      <form
        className="flex max-w-md flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const parsed = workspaceNameSchema.safeParse(value);
          if (!parsed.success) return setInvalid(parsed.error.issues[0]?.message ?? "Invalid");
          setInvalid(null);
          rename.mutate(parsed.data);
        }}
      >
        <Label htmlFor="workspace-name">Name</Label>
        <div className="flex gap-2">
          <Input
            id="workspace-name"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            disabled={!isOwner}
          />
          {isOwner && (
            <Button type="submit" className="text-white" disabled={rename.isPending}>
              Save
            </Button>
          )}
        </div>
        {invalid && <p className="text-sm font-medium text-destructive-text">{invalid}</p>}
        <ErrorText error={rename.error} />
        {rename.isSuccess && (
          <p role="status" className="text-sm">
            Saved.
          </p>
        )}
      </form>
    </Section>
  );
}

function MembersSection({ workspaceId, isOwner }: { workspaceId: string; isOwner: boolean }) {
  const members = useMembers(workspaceId);
  const me = useMe();
  const navigate = useNavigate();
  const { changeRole, removeMember } = useWorkspaceMutations(workspaceId);
  const myId = me.data?.user.id;

  return (
    <Section
      title="Members"
      description="Roles: owners manage the workspace, editors change boards and tasks, viewers can only look."
    >
      <ErrorText error={members.error ?? changeRole.error ?? removeMember.error} />
      <ul className="divide-y rounded-md border">
        {members.data?.map((member: Member) => {
          const isMe = member.userId === myId;
          return (
            <li key={member.userId} className="flex flex-wrap items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">
                  {member.displayName}
                  {isMe && <span className="text-muted-foreground"> (you)</span>}
                </div>
                <div className="truncate text-sm text-muted-foreground">{member.email}</div>
              </div>
              {isOwner ? (
                <Select
                  value={member.role}
                  onValueChange={(role) =>
                    changeRole.mutate({ userId: member.userId, role: role as WorkspaceRole })
                  }
                >
                  <SelectTrigger className="w-32" aria-label={`Role for ${member.displayName}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["owner", "editor", "viewer"] as const).map((role) => (
                      <SelectItem key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-sm text-muted-foreground">{ROLE_LABELS[member.role]}</span>
              )}
              {(isOwner || isMe) && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={removeMember.isPending}
                  onClick={() =>
                    removeMember.mutate(member.userId, {
                      // After leaving, this workspace is gone from the caller's list.
                      onSuccess: () => {
                        if (isMe) void navigate("/");
                      },
                    })
                  }
                >
                  {isMe ? "Leave" : "Remove"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function InvitesSection({ workspaceId }: { workspaceId: string }) {
  const invites = useInvites(workspaceId, true);
  const { createInvite, revokeInvite } = useWorkspaceMutations(workspaceId);
  const [role, setRole] = useState<InviteRole>("editor");
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);

  return (
    <Section
      title="Invite people"
      description={`Each link lets one person join with the role you choose. Links expire after ${INVITE_TTL_DAYS} days.`}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-2">
          <Label htmlFor="invite-role">Role</Label>
          <Select value={role} onValueChange={(value) => setRole(value as InviteRole)}>
            <SelectTrigger id="invite-role" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="editor">Editor</SelectItem>
              <SelectItem value="viewer">Viewer</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          className="text-white"
          disabled={createInvite.isPending}
          onClick={() =>
            createInvite.mutate(role, {
              onSuccess: (invite) => {
                setCreated(invite);
                setCopied(false);
              },
            })
          }
        >
          Create invite link
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{ROLE_HELP[role]}.</p>
      <ErrorText error={createInvite.error ?? revokeInvite.error ?? invites.error} />

      {created && (
        <div className="space-y-2 rounded-md border bg-muted/40 p-3">
          <p className="text-sm">
            Send this link to the person you&apos;re inviting. It&apos;s shown only once and works
            once.
          </p>
          <div className="flex gap-2">
            <Input
              readOnly
              value={created.url}
              aria-label="Invite link"
              className="font-mono text-xs"
            />
            <Button
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(created.url).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}

      {invites.data && invites.data.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Pending invites</h3>
          <ul className="divide-y rounded-md border">
            {invites.data.map((invite) => (
              <li key={invite.id} className="flex items-center gap-3 p-3 text-sm">
                <span className="flex-1">
                  {ROLE_LABELS[invite.role]} invite
                  {invite.createdByName ? ` from ${invite.createdByName}` : ""}, expires{" "}
                  {new Date(invite.expiresAt).toLocaleDateString()}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revokeInvite.isPending}
                  onClick={() => revokeInvite.mutate(invite.id)}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

function DangerSection({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { remove } = useWorkspaceMutations(workspaceId);
  const navigate = useNavigate();
  const [confirmation, setConfirmation] = useState("");
  return (
    <Section
      title="Delete workspace"
      description="Deletes every board and task in it, for everyone."
    >
      <Dialog onOpenChange={() => setConfirmation("")}>
        <DialogTrigger asChild>
          <Button variant="destructive" className="w-fit">
            Delete this workspace
          </Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive-text">Delete {name}?</DialogTitle>
            <DialogDescription>
              This removes all of its boards, tasks and members and can&apos;t be undone. Type the
              workspace name to confirm.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            aria-label="Workspace name"
            placeholder={name}
          />
          <ErrorText error={remove.error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Cancel</Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={confirmation !== name || remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => void navigate("/") })}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
