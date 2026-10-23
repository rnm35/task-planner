import { useQueryClient } from "@tanstack/react-query";
import { CircleUser } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient, authErrorMessage } from "@/lib/auth-client";
import { useMe } from "@/lib/queries";

/**
 * Who's signed in, plus sign-out. "Sign out of all devices" deletes every session row for this
 * user on the server, so cookies on other browsers stop working on their next request.
 */
export default function AccountMenu() {
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const signOut = async (everywhere: boolean) => {
    setError(null);
    const result = everywhere ? await authClient.revokeSessions() : await authClient.signOut();
    if (result.error) {
      setError(authErrorMessage(result.error));
      return;
    }
    queryClient.clear();
    await navigate("/sign-in", { replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="dark:text-white">
          <CircleUser className="h-5 w-5" />
          <span className="sr-only">Account</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="font-semibold">{me.data?.user.displayName}</div>
          <div className="truncate text-xs text-muted-foreground">{me.data?.user.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={() => void navigate("/settings/security")}
        >
          Security
        </DropdownMenuItem>
        <DropdownMenuItem
          className="cursor-pointer"
          onSelect={() => void navigate("/settings/tokens")}
        >
          Access tokens
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="cursor-pointer" onSelect={() => void signOut(false)}>
          Sign out
        </DropdownMenuItem>
        <DropdownMenuItem className="cursor-pointer" onSelect={() => void signOut(true)}>
          Sign out of all devices
        </DropdownMenuItem>
        {error && <p className="px-2 py-1.5 text-sm text-destructive-text">{error}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
