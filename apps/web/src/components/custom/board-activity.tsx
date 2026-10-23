import { format, formatDistanceToNow } from "date-fns";
import { History } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { activityText } from "@/lib/activity";
import { errorMessage } from "@/lib/api";
import { initials } from "@/lib/people";
import { useBoardActivity, useWorkspaceMembers } from "@/lib/queries";

/**
 * The board's activity log in a side panel. It loads when first opened (not with the board),
 * then new entries arrive live at the top (lib/live.ts); "Show older" pages back.
 */
export default function BoardActivity({ boardId }: { boardId: string }) {
  const [open, setOpen] = useState(false);
  const activity = useBoardActivity(boardId, open);
  const members = useWorkspaceMembers();
  const nameOf = (userId: string | null) =>
    members.find((member) => member.userId === userId)?.displayName ?? "Former member";
  const entries = activity.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2">
          <History className="h-4 w-4" aria-hidden="true" />
          Activity
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex flex-col gap-4" aria-describedby={undefined}>
        <SheetTitle>Activity</SheetTitle>
        <div className="-mx-2 flex-1 overflow-y-auto px-2">
          {activity.isPending && open && <p className="text-sm text-muted-foreground">Loading…</p>}
          {activity.isError && (
            <p className="text-sm text-destructive-text">{errorMessage(activity.error)}</p>
          )}
          {activity.isSuccess && entries.length === 0 && (
            <p className="text-sm text-muted-foreground">Nothing has happened on this board yet.</p>
          )}
          <ol className="space-y-4">
            {entries.map((entry) => {
              const actor = nameOf(entry.actorId);
              const at = new Date(entry.createdAt);
              return (
                <li key={entry.id} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.65rem] font-semibold"
                  >
                    {initials(actor)}
                  </span>
                  <div className="min-w-0 text-sm">
                    <p className="break-words">
                      <span className="font-medium">{actor}</span>{" "}
                      {activityText(entry, (userId) => nameOf(userId))}
                    </p>
                    <time
                      dateTime={entry.createdAt}
                      title={format(at, "d MMM yyyy, HH:mm")}
                      className="text-xs text-muted-foreground"
                    >
                      {formatDistanceToNow(at, { addSuffix: true })}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
          {activity.hasNextPage && (
            <Button
              variant="link"
              size="sm"
              className="mt-2 h-auto p-0"
              disabled={activity.isFetchingNextPage}
              onClick={() => void activity.fetchNextPage()}
            >
              {activity.isFetchingNextPage ? "Loading…" : "Show older"}
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
