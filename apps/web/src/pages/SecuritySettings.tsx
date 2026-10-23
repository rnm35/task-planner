import { totpCodeSchema } from "@taskplanner/shared";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState, type FormEvent, type ReactNode } from "react";
import AppHeader from "@/components/custom/app-header";
import RecoveryCodes from "@/components/custom/recovery-codes";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { queryKeys, useMe } from "@/lib/queries";

type Step =
  | { kind: "idle"; notice?: string }
  | { kind: "password"; action: "enable" | "disable" | "regenerate" }
  | { kind: "scan"; totpURI: string; backupCodes: string[] }
  | { kind: "new-codes"; backupCodes: string[] };

/**
 * Two-step verification settings. Every change asks for the password again, so someone using an
 * unlocked, signed-in browser can't quietly add their own authenticator or switch MFA off.
 */
export default function SecuritySettingsPage() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const enabled = me.data?.user.twoFactorEnabled ?? false;

  const refreshMe = () => queryClient.invalidateQueries({ queryKey: queryKeys.me });

  // Demo accounts have no password, so there is nothing to protect with a second step (the
  // server refuses these requests for them too).
  if (me.data?.user.demoExpiresAt) {
    return (
      <div className="flex flex-col">
        <AppHeader title="Security" />
        <main className="p-4 lg:p-6">
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle className="text-lg lg:text-xl">Not available in the demo</CardTitle>
              <CardDescription>
                Demo accounts have no password, so two-step verification can&apos;t be set up.
                Create your own account to try it.
              </CardDescription>
            </CardHeader>
          </Card>
        </main>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <AppHeader title="Security" />
      <main className="flex flex-col gap-4 p-4 lg:p-6">
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg sm:text-lg lg:text-xl">
              {enabled ? (
                <ShieldCheck className="h-5 w-5 text-green-500" />
              ) : (
                <ShieldOff className="h-5 w-5 text-muted-foreground" />
              )}
              Two-step verification is {enabled ? "on" : "off"}
            </CardTitle>
            <CardDescription>
              {enabled
                ? "Signing in needs your password and a code from your authenticator app (or a recovery code)."
                : "Add a second step to signing in: a 6-digit code from an authenticator app such as Google Authenticator, Microsoft Authenticator, 1Password or Bitwarden."}
            </CardDescription>
          </CardHeader>
          <div className="space-y-4 p-4 pt-0 lg:p-6 lg:pt-0">
            {step.kind === "idle" && (
              <>
                {step.notice && (
                  <p
                    role="status"
                    className="text-sm font-medium text-green-600 dark:text-green-400"
                  >
                    {step.notice}
                  </p>
                )}
                {enabled ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setStep({ kind: "password", action: "regenerate" })}
                    >
                      New recovery codes
                    </Button>
                    <Button
                      variant="destructive"
                      onClick={() => setStep({ kind: "password", action: "disable" })}
                    >
                      Turn off
                    </Button>
                  </div>
                ) : (
                  <Button
                    className="text-white"
                    onClick={() => setStep({ kind: "password", action: "enable" })}
                  >
                    Set up authenticator app
                  </Button>
                )}
              </>
            )}

            {step.kind === "password" && (
              <PasswordStep
                action={step.action}
                onCancel={() => setStep({ kind: "idle" })}
                onDone={async (result) => {
                  if (result.kind === "enabled") {
                    setStep({
                      kind: "scan",
                      totpURI: result.totpURI,
                      backupCodes: result.backupCodes,
                    });
                  } else if (result.kind === "regenerated") {
                    setStep({ kind: "new-codes", backupCodes: result.backupCodes });
                  } else {
                    await refreshMe();
                    setStep({ kind: "idle", notice: "Two-step verification is off." });
                  }
                }}
              />
            )}

            {step.kind === "scan" && (
              <ScanStep
                totpURI={step.totpURI}
                backupCodes={step.backupCodes}
                onCancel={() => setStep({ kind: "idle" })}
                onConfirmed={async () => {
                  await refreshMe();
                  setStep({ kind: "idle", notice: "Two-step verification is on." });
                }}
              />
            )}

            {step.kind === "new-codes" && (
              <div className="space-y-4">
                <p className="text-sm">
                  Your old recovery codes no longer work. Save these somewhere safe; you won&apos;t
                  see them again.
                </p>
                <RecoveryCodes codes={step.backupCodes} />
                <Button className="text-white" onClick={() => setStep({ kind: "idle" })}>
                  Done
                </Button>
              </div>
            )}
          </div>
        </Card>
      </main>
    </div>
  );
}

type PasswordResult =
  | { kind: "enabled"; totpURI: string; backupCodes: string[] }
  | { kind: "regenerated"; backupCodes: string[] }
  | { kind: "disabled" };

const ACTION_LABELS: Record<"enable" | "disable" | "regenerate", string> = {
  enable: "Continue",
  disable: "Turn off two-step verification",
  regenerate: "Create new recovery codes",
};

function PasswordStep({
  action,
  onCancel,
  onDone,
}: {
  action: "enable" | "disable" | "regenerate";
  onCancel: () => void;
  onDone: (result: PasswordResult) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError("Enter your password");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      if (action === "enable") {
        const result = await authClient.twoFactor.enable({ password });
        if (result.error) return setError(authErrorMessage(result.error));
        // The plugin also supports emailed one-time codes; only authenticator apps are set up here.
        if (result.data.method !== "totp")
          return setError("Unexpected response. Please try again.");
        await onDone({
          kind: "enabled",
          totpURI: result.data.totpURI,
          backupCodes: result.data.backupCodes,
        });
      } else if (action === "regenerate") {
        const result = await authClient.twoFactor.generateBackupCodes({ password });
        if (result.error) return setError(authErrorMessage(result.error));
        await onDone({ kind: "regenerated", backupCodes: result.data.backupCodes });
      } else {
        const result = await authClient.twoFactor.disable({ password });
        if (result.error) return setError(authErrorMessage(result.error));
        await onDone({ kind: "disabled" });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="max-w-sm space-y-3" noValidate>
      <div className="space-y-2">
        <Label htmlFor="confirm-password">Confirm your password</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoFocus
        />
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={action === "disable" ? "destructive" : "default"}
          className={action === "disable" ? undefined : "text-white"}
          disabled={submitting}
        >
          {ACTION_LABELS[action]}
        </Button>
      </div>
    </form>
  );
}

/** "JBSWY3DPEHPK3PXP" → "JBSW Y3DP EHPK 3PXP", easier to type into an app by hand. */
function manualKey(totpURI: string): string {
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

function ScanStep({
  totpURI,
  backupCodes,
  onCancel,
  onConfirmed,
}: {
  totpURI: string;
  backupCodes: string[];
  onCancel: () => void;
  onConfirmed: () => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Invalid code");
      return;
    }
    setError(null);
    setSubmitting(true);
    // A correct code switches MFA on; the server also replaces this browser's session cookie.
    const result = await authClient.twoFactor.verifyTotp({ code: parsed.data });
    setSubmitting(false);
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    await onConfirmed();
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="font-semibold">1. Scan this QR code with your authenticator app</h3>
        {/* White background and quiet zone so the code scans in dark mode too. */}
        <div className="w-fit rounded-md bg-white p-3">
          <QRCodeSVG
            value={totpURI}
            size={176}
            marginSize={1}
            title="QR code for your authenticator app"
          />
        </div>
        <p className="text-sm text-muted-foreground">
          Can&apos;t scan it? Enter this key instead:{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
            {manualKey(totpURI)}
          </code>
        </p>
      </section>

      <section className="space-y-3">
        <h3 className="font-semibold">2. Save your recovery codes</h3>
        <p className="text-sm text-muted-foreground">
          If you lose your phone, each of these codes lets you sign in once. They&apos;re shown only
          now.
        </p>
        <RecoveryCodes codes={backupCodes} />
      </section>

      <section>
        <h3 className="mb-3 font-semibold">3. Enter the code your app shows</h3>
        <form onSubmit={(event) => void submit(event)} className="max-w-sm space-y-3" noValidate>
          <Label htmlFor="confirm-code" className="sr-only">
            Authentication code
          </Label>
          <Input
            id="confirm-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            autoComplete="one-time-code"
            inputMode="numeric"
            placeholder="123456"
          />
          <ErrorText>{error}</ErrorText>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" className="text-white" disabled={submitting}>
              Turn on
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm font-medium text-destructive-text">
      {children}
    </p>
  );
}
