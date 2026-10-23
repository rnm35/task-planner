import type { Viewer } from "@taskplanner/shared";
import { initials } from "@/lib/people";
import { useMe } from "@/lib/queries";

const MAX_SHOWN = 5;

/** Everyone else who has this board open, as initials; names on hover and for screen readers. */
export default function BoardViewers({ viewers }: { viewers: Viewer[] }) {
  const myId = useMe().data?.user.id;
  const others = viewers.filter((viewer) => viewer.userId !== myId);
  if (others.length === 0) return null;

  const shown = others.slice(0, MAX_SHOWN);
  const hidden = others.length - shown.length;
  const names = others.map((viewer) => viewer.displayName).join(", ");
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="sr-only">Also viewing this board: {names}</span>
      <span aria-hidden="true">Also here</span>
      <ul className="flex -space-x-2" aria-hidden="true">
        {shown.map((viewer) => (
          <li
            key={viewer.userId}
            title={viewer.displayName}
            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-primary text-[0.65rem] font-semibold text-white"
          >
            {initials(viewer.displayName)}
          </li>
        ))}
        {hidden > 0 && (
          <li
            title={others
              .slice(MAX_SHOWN)
              .map((viewer) => viewer.displayName)
              .join(", ")}
            className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-muted text-[0.65rem] font-semibold"
          >
            +{hidden}
          </li>
        )}
      </ul>
    </div>
  );
}
