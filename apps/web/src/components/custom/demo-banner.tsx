import { formatDistanceToNow } from "date-fns";
import { Link } from "react-router";
import { useMe } from "@/lib/queries";

/** Tells a demo visitor that the account is temporary, and when it goes. Nothing for real accounts. */
export default function DemoBanner() {
  const expiresAt = useMe().data?.user.demoExpiresAt;
  if (!expiresAt) return null;
  return (
    <div
      role="status"
      className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100 lg:px-6"
    >
      You&apos;re trying the demo. This account and everything in it will be deleted{" "}
      {formatDistanceToNow(new Date(expiresAt), { addSuffix: true })}.{" "}
      <Link to="/sign-up" className="font-medium underline underline-offset-4">
        Create your own account
      </Link>{" "}
      to keep your work.
    </div>
  );
}
