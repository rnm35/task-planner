import { CalendarCheck2 } from "lucide-react";
import type { ReactNode } from "react";
import ModeToggle from "@/components/custom/mode-toggle";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/** Centered card used by the sign-in and sign-up pages. */
export default function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 items-center justify-between border-b bg-muted/40 px-4 lg:h-[60px] lg:px-6">
        <div className="flex items-center gap-2 font-semibold">
          <CalendarCheck2 className="h-6 w-6" />
          <span>Task Planner</span>
        </div>
        <ModeToggle />
      </header>
      <main className="flex flex-1 items-center justify-center p-4">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="text-xl sm:text-xl lg:text-2xl">{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </CardHeader>
          <div className="p-4 pt-0 lg:p-6 lg:pt-0">{children}</div>
        </Card>
      </main>
    </div>
  );
}
