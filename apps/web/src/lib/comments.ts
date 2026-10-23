import type { Comment, CommentPage } from "@taskplanner/shared";
import type { InfiniteData } from "@tanstack/react-query";

/*
 * A task's comments are cached as pages from the API: pages[0] is the newest page, each later
 * page is older, and every page's items are oldest first. These helpers keep that cache right
 * when comments arrive from this client or from someone else (live events), without refetching.
 * All are pure and never mutate the cache they're given.
 */
export type CommentPages = InfiniteData<CommentPage, unknown>;

/** The whole thread, oldest first. */
export function threadOf(data: CommentPages | undefined): Comment[] {
  return data ? data.pages.toReversed().flatMap((page) => page.items) : [];
}

/** Replaces a comment wherever it is, or adds a new one at the end (newest). */
export function upsertComment(data: CommentPages, comment: Comment): CommentPages {
  const exists = data.pages.some((page) => page.items.some((c) => c.id === comment.id));
  const pages = data.pages.map((page, index) => {
    if (exists) {
      return { ...page, items: page.items.map((c) => (c.id === comment.id ? comment : c)) };
    }
    return index === 0 ? { ...page, items: [...page.items, comment] } : page;
  });
  return { ...data, pages };
}

export function removeComment(data: CommentPages, commentId: string): CommentPages {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.filter((c) => c.id !== commentId),
    })),
  };
}
