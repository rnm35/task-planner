import {
  TOKEN_NAME_MAX,
  type CreatedToken,
  type PersonalAccessToken,
  type TokenScope,
} from "@taskplanner/shared";
import { format } from "date-fns";
import { useId, useState, type FormEvent } from "react";
import AppHeader from "@/components/custom/app-header";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useMe, useTokenMutations, useTokens } from "@/lib/queries";

const ALL_WORKSPACES = "all";
const EXPIRY_CHOICES = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

/**
 * Personal access tokens for the MCP server, so an AI assistant can work on your boards as you.
 * A new token is shown once; afterwards only its first characters are listed.
 */
export default function AccessTokensPage() {
  const tokens = useTokens();
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const endpoint = `${window.location.origin}/api/mcp`;

  return (
    <div className="flex flex-col">
      <AppHeader title="Access tokens" />
      <main className="flex max-w-3xl flex-col gap-4 p-4 lg:p-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg lg:text-xl">Connect an AI assistant</CardTitle>
            <CardDescription>
              Assistants that speak the Model Context Protocol (MCP), such as Claude Code, can list
              your boards, read and search tasks, and (with write access) add and move tasks, as
              you. Give one a token below and this address:
            </CardDescription>
          </CardHeader>
          <div className="space-y-2 p-4 pt-0 text-sm lg:p-6 lg:pt-0">
            <code className="block break-all rounded bg-muted px-2 py-1">{endpoint}</code>
            <p className="text-muted-foreground">For example, with Claude Code:</p>
            <code className="block break-all rounded bg-muted px-2 py-1">
              claude mcp add --transport http task-planner {endpoint} --header &quot;Authorization:
              Bearer YOUR_TOKEN&quot;
            </code>
          </div>
        </Card>

        {created ? (
          <NewToken created={created} onDone={() => setCreated(null)} />
        ) : (
          <CreateToken onCreated={setCreated} />
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-lg lg:text-xl">Your tokens</CardTitle>
          </CardHeader>
          <div className="p-4 pt-0 lg:p-6 lg:pt-0">
            {tokens.isError && (
              <p className="text-sm text-destructive-text">{errorMessage(tokens.error)}</p>
            )}
            {tokens.isSuccess && tokens.data.length === 0 && (
              <p className="text-sm text-muted-foreground">No tokens yet.</p>
            )}
            <ul className="divide-y">
              {tokens.data?.map((token) => (
                <TokenRow key={token.id} token={token} />
              ))}
            </ul>
          </div>
        </Card>
      </main>
    </div>
  );
}

function CreateToken({ onCreated }: { onCreated: (created: CreatedToken) => void }) {
  const id = useId();
  const workspaces = useMe().data?.workspaces ?? [];
  const { create } = useTokenMutations();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<TokenScope>("read");
  const [workspace, setWorkspace] = useState(ALL_WORKSPACES);
  const [expiry, setExpiry] = useState("90");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(
      {
        name,
        scope,
        workspaceId: workspace === ALL_WORKSPACES ? null : workspace,
        expiresInDays: expiry === "never" ? null : Number(expiry),
      },
      {
        onSuccess: (result) => {
          setName("");
          onCreated(result);
        },
      },
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg lg:text-xl">Create a token</CardTitle>
        <CardDescription>
          A token can do at most what you can do, and less if you choose. Give it only the access
          the assistant needs.
        </CardDescription>
      </CardHeader>
      <form onSubmit={submit} className="grid gap-4 p-4 pt-0 sm:grid-cols-2 lg:p-6 lg:pt-0">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={TOKEN_NAME_MAX}
            placeholder="Claude Code on my laptop"
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-scope`}>Access</Label>
          <Select value={scope} onValueChange={(value) => setScope(value as TokenScope)}>
            <SelectTrigger id={`${id}-scope`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="read">Read only</SelectItem>
              <SelectItem value="write">Read and write</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-workspace`}>Workspaces</Label>
          <Select value={workspace} onValueChange={setWorkspace}>
            <SelectTrigger id={`${id}-workspace`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_WORKSPACES}>All my workspaces</SelectItem>
              {workspaces.map((w) => (
                <SelectItem key={w.id} value={w.id}>
                  Only {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-expiry`}>Expires after</Label>
          <Select value={expiry} onValueChange={setExpiry}>
            <SelectTrigger id={`${id}-expiry`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_CHOICES.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-end">
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Create token
          </Button>
        </div>
        {create.isError && (
          <p role="alert" className="text-sm text-destructive-text sm:col-span-2">
            {errorMessage(create.error)}
          </p>
        )}
      </form>
    </Card>
  );
}

/** The new token, shown this once, with a copy button. */
function NewToken({ created, onDone }: { created: CreatedToken; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(created.token).then(() => setCopied(true));
  };
  return (
    <Card className="border-green-600">
      <CardHeader>
        <CardTitle className="text-lg lg:text-xl">“{created.info.name}” is ready</CardTitle>
        <CardDescription>
          Copy it now: this is the only time it is shown. Treat it like a password; anyone with it
          can act as you within its limits.
        </CardDescription>
      </CardHeader>
      <div className="space-y-3 p-4 pt-0 lg:p-6 lg:pt-0">
        <code className="block break-all rounded bg-muted px-2 py-1 text-sm">{created.token}</code>
        <div className="flex gap-2">
          <Button type="button" onClick={copy}>
            {copied ? "Copied" : "Copy token"}
          </Button>
          <Button type="button" variant="secondary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    </Card>
  );
}

function TokenRow({ token }: { token: PersonalAccessToken }) {
  const workspaces = useMe().data?.workspaces ?? [];
  const { revoke } = useTokenMutations();
  const [confirming, setConfirming] = useState(false);
  // Read once when the row appears, so rendering stays pure; a page reload refreshes it.
  const [now] = useState(() => Date.now());
  const day = (iso: string) => format(new Date(iso), "d MMM yyyy");
  const expired = token.expiresAt !== null && Date.parse(token.expiresAt) <= now;
  const status = token.revokedAt
    ? `Revoked ${day(token.revokedAt)}`
    : expired
      ? "Expired"
      : token.expiresAt
        ? `Expires ${day(token.expiresAt)}`
        : "Never expires";
  const where = token.workspaceId
    ? `Only ${workspaces.find((w) => w.id === token.workspaceId)?.name ?? "one workspace"}`
    : "All workspaces";

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
      <div className="min-w-0">
        <p className="font-medium">
          {token.name}{" "}
          <span className="font-mono text-xs text-muted-foreground">{token.prefix}…</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {token.scope === "write" ? "Read and write" : "Read only"} · {where} · {status} ·{" "}
          {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : "never used"}
        </p>
      </div>
      {!token.revokedAt && !expired && (
        <div className="flex gap-2">
          {confirming ? (
            <>
              <Button
                size="sm"
                variant="destructive"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(token.id)}
              >
                Revoke now
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirming(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              Revoke
            </Button>
          )}
        </div>
      )}
      {revoke.isError && (
        <p className="w-full text-sm text-destructive-text">{errorMessage(revoke.error)}</p>
      )}
    </li>
  );
}
