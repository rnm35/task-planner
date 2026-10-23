import { CalendarCheck2, Menu } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import BoardNav from "./board-nav";
import AccountMenu from "./account-menu";
import ModeToggle from "./mode-toggle";
import WorkspaceSwitcher from "./workspace-switcher";

/** Page header: mobile navigation sheet, page title, theme toggle and page-specific actions. */
export default function AppHeader({
  title,
  children,
}: {
  title?: ReactNode;
  children?: ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false);
  return (
    <header className="flex h-14 items-center gap-4 border-b bg-muted/40 px-4 lg:h-[60px] lg:px-6">
      <Sheet open={navOpen} onOpenChange={setNavOpen}>
        <SheetTrigger asChild>
          <Button variant="outline" size="icon" className="shrink-0 md:hidden">
            <Menu className="h-5 w-5" />
            <span className="sr-only">Toggle navigation menu</span>
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="flex flex-col" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <nav className="grid gap-2 text-lg font-medium">
            <Link
              to="/"
              onClick={() => setNavOpen(false)}
              className="mb-4 flex items-center gap-2 px-3 text-lg font-semibold"
            >
              <CalendarCheck2 className="h-6 w-6" />
              <span>Task Planner</span>
            </Link>
            <div className="mb-2 text-base">
              <WorkspaceSwitcher onNavigate={() => setNavOpen(false)} />
            </div>
            <BoardNav onNavigate={() => setNavOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>
      <div className="w-full flex-1 font-semibold">{title}</div>
      <ModeToggle />
      <AccountMenu />
      {children}
    </header>
  );
}
