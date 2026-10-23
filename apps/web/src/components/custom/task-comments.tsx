import {
  canDeleteComment,
  canEditComment,
  COMMENT_BODY_MAX,
  commentBodySchema,
  roleCan,
  type Comment,
  type WorkspaceRole,
} from "@taskplanner/shared";
import { format, formatDistanceToNow } from "date-fns";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api";
import { threadOf } from "@/lib/comments";
import { initials } from "@/lib/people";
import {
  useCommentMutations,
  useCurrentWorkspace,
  useMe,
  useTaskComments,
  useWorkspaceMembers,
} from "@/lib/queries";

/**
 * A task's comment thread, oldest first, with "show older" paging. Comment text is rendered as
 * plain text (React escapes it), never as HTML. Who may comment, edit and delete comes from the
 * shared rules the API enforces; this only decides which controls to show.
 */
export default function TaskComments({ taskId }: { taskId: string }) {
  const headingId = useId();
  const comments = useTaskComments(taskId);
  const { add, edit, remove } = useCommentMutations(taskId);
  const role = useCurrentWorkspace().workspace?.role;
  const myId = useMe().data?.user.id ?? "";
  const members = useWorkspaceMembers();
  const [draft, setDraft] = useState("");

  const nameOf = (authorId: string | null) =>
    members.find((member) => member.userId === authorId)?.displayName ?? "Former member";
  const thread = threadOf(comments.data);
  const canWrite = role ? roleCan(role, "write") : false;
  const draftCheck = commentBodySchema.safeParse(draft);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!draftCheck.success || add.isPending) return;
    add.mutate(draftCheck.data, { onSuccess: () => setDraft("") });
  };
  // Ctrl+Enter (Cmd+Enter on a Mac) posts, as in most comment boxes.
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) submit();
  };

  return (
    <section aria-labelledby={headingId} className="space-y-3 border-t pt-4">
      <h3 id={headingId} className="text-sm font-semibold">
        Comments
      </h3>

      {comments.hasNextPage && (
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0"
          disabled={comments.isFetchingNextPage}
          onClick={() => void comments.fetchNextPage()}
        >
          {comments.isFetchingNextPage ? "Loading…" : "Show older comments"}
        </Button>
      )}
      {comments.isError && (
        <p className="text-sm text-destructive-text">{errorMessage(comments.error)}</p>
      )}
      {comments.isSuccess && thread.length === 0 && (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      )}

      <ol className="space-y-3">
        {thread.map((comment) => (
          <CommentItem
            key={comment.id}
            comment={comment}
            author={nameOf(comment.authorId)}
            role={role}
            myId={myId}
            onEdit={(body, done) =>
              edit.mutate({ commentId: comment.id, body }, { onSuccess: done })
            }
            onDelete={() => remove.mutate(comment.id)}
          />
        ))}
      </ol>
      {(edit.isError || remove.isError) && (
        <p role="alert" className="text-sm text-destructive-text">
          {errorMessage(edit.error ?? remove.error)}
        </p>
      )}

      {canWrite && (
        <form onSubmit={submit} className="space-y-2">
          <label htmlFor={`${headingId}-new`} className="sr-only">
            Add a comment
          </label>
          <Textarea
            id={`${headingId}-new`}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Add a comment…"
            maxLength={COMMENT_BODY_MAX}
            className="min-h-[60px]"
          />
          {add.isError && (
            <p role="alert" className="text-sm text-destructive-text">
              {errorMessage(add.error)}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!draftCheck.success || add.isPending}>
              Comment
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function CommentItem({
  comment,
  author,
  role,
  myId,
  onEdit,
  onDelete,
}: {
  comment: Comment;
  author: string;
  role: WorkspaceRole | undefined;
  myId: string;
  onEdit: (body: string, done: () => void) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const mayEdit = role ? canEditComment(role, myId, comment) : false;
  const mayDelete = role ? canDeleteComment(role, myId, comment) : false;
  const created = new Date(comment.createdAt);
  const editCheck = commentBodySchema.safeParse(editing ?? "");

  return (
    <li className="flex gap-2">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.65rem] font-semibold"
      >
        {initials(author)}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{author}</span>{" "}
          <time dateTime={comment.createdAt} title={format(created, "d MMM yyyy, HH:mm")}>
            {formatDistanceToNow(created, { addSuffix: true })}
          </time>
          {comment.editedAt && <span> (edited)</span>}
        </p>

        {editing === null ? (
          <p className="whitespace-pre-wrap break-words text-sm">{comment.body}</p>
        ) : (
          <div className="space-y-2">
            <Textarea
              aria-label="Edit comment"
              value={editing}
              onChange={(event) => setEditing(event.target.value)}
              maxLength={COMMENT_BODY_MAX}
              className="min-h-[60px]"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!editCheck.success}
                onClick={() => editCheck.success && onEdit(editCheck.data, () => setEditing(null))}
              >
                Save
              </Button>
            </div>
          </div>
        )}

        {editing === null && (mayEdit || mayDelete) && (
          <div className="flex gap-3 text-xs">
            {mayEdit && (
              <button
                type="button"
                className="text-muted-foreground underline-offset-4 hover:underline"
                onClick={() => setEditing(comment.body)}
              >
                Edit
              </button>
            )}
            {mayDelete &&
              (confirming ? (
                <>
                  <button
                    type="button"
                    className="font-medium text-destructive-text underline-offset-4 hover:underline"
                    onClick={onDelete}
                  >
                    Delete this comment
                  </button>
                  <button
                    type="button"
                    className="text-muted-foreground underline-offset-4 hover:underline"
                    onClick={() => setConfirming(false)}
                  >
                    Keep it
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="text-muted-foreground underline-offset-4 hover:underline"
                  onClick={() => setConfirming(true)}
                >
                  Delete
                </button>
              ))}
          </div>
        )}
      </div>
    </li>
  );
}
