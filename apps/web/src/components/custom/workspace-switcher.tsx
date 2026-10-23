import { Check, ChevronsUpDown, Plus, Settings } from "lucide-react";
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
import { useCurrentWorkspace } from "@/lib/queries";
import { selectWorkspace } from "@/lib/workspace-selection";
import NewWorkspaceDialog from "./new-workspace-dialog";

const ROLE_LABELS = { owner: "Owner", editor: "Editor", viewer: "Viewer" } as const;

/** Shows the current workspace and the caller's role in it; switches between workspaces. */
export default function WorkspaceSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const { workspace, workspaces } = useCurrentWorkspace();
  const navigate = useNavigate();

  return (
    <div className="flex items-center gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-auto min-w-0 flex-1 justify-between px-3 py-2">
            <span className="flex min-w-0 flex-col items-start text-left">
              <span className="w-full truncate text-sm font-semibold">{workspace?.name}</span>
              {workspace && (
                <span className="text-xs font-normal text-muted-foreground">
                  {ROLE_LABELS[workspace.role]}
                </span>
              )}
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
            <span className="sr-only">Switch workspace</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          {workspaces.map((w) => (
            <DropdownMenuItem
              key={w.id}
              className="cursor-pointer"
              onSelect={() => {
                selectWorkspace(w.id);
                onNavigate?.();
                void navigate("/");
              }}
            >
              <Check className={`mr-2 h-4 w-4 ${w.id === workspace?.id ? "" : "invisible"}`} />
              <span className="flex-1 truncate">{w.name}</span>
              <span className="ml-2 text-xs text-muted-foreground">{ROLE_LABELS[w.role]}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="cursor-pointer"
            onSelect={() => {
              onNavigate?.();
              void navigate("/settings/workspace");
            }}
          >
            <Settings className="mr-2 h-4 w-4" />
            Workspace settings
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NewWorkspaceDialog
        trigger={
          <Button variant="outline" size="icon" className="shrink-0">
            <Plus className="h-4 w-4" />
            <span className="sr-only">New workspace</span>
          </Button>
        }
      />
    </div>
  );
}
