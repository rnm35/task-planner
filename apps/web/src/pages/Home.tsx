import { monthRange, TASK_STATUSES, type Task } from "@taskplanner/shared";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import AppHeader from "@/components/custom/app-header";
import TaskCard from "@/components/custom/task-card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/api";
import { useCurrentWorkspace, useDueTasks } from "@/lib/queries";
import { STATUS_LABELS } from "@/lib/tasks";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Month overview: every task in the workspace due in the selected month, filterable by status. */
export default function HomePage() {
  const today = new Date();
  const [month, setMonth] = useState({ year: today.getFullYear(), month: today.getMonth() + 1 });
  const { workspace, can } = useCurrentWorkspace();
  const range = monthRange(month.year, month.month);
  const due = useDueTasks(workspace?.id, { dueFrom: range.from, dueTo: range.to });

  const step = (delta: number) =>
    setMonth(({ year, month: m }) => {
      const index = year * 12 + (m - 1) + delta;
      return { year: Math.floor(index / 12), month: (index % 12) + 1 };
    });

  const tasks = due.data ?? [];
  const tabs: Array<{ value: string; label: string; tasks: Task[] }> = [
    { value: "all", label: "All", tasks },
    ...TASK_STATUSES.map((status) => ({
      value: status,
      label: STATUS_LABELS[status],
      tasks: tasks.filter((task) => task.status === status),
    })),
  ];

  return (
    <div className="flex flex-col">
      <AppHeader />
      <div className="flex items-center space-x-3 self-end p-4">
        <Button onClick={() => step(-1)} className="text-white" size="icon">
          <ChevronLeft />
          <span className="sr-only">Previous month</span>
        </Button>
        <span className="text-lg font-medium" aria-live="polite">
          {MONTH_NAMES[month.month - 1]} {month.year}
        </span>
        <Button onClick={() => step(1)} className="text-white" size="icon">
          <ChevronRight />
          <span className="sr-only">Next month</span>
        </Button>
      </div>

      <main className="flex w-full p-4">
        <Tabs defaultValue="all" className="w-full">
          <TabsList className="w-full">
            {tabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {due.isError && <p className="p-3 text-destructive-text">{errorMessage(due.error)}</p>}
          {tabs.map((tab) => (
            <TabsContent key={tab.value} value={tab.value}>
              {due.isSuccess && tab.tasks.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">No tasks due this month.</p>
              ) : (
                <div className="grid w-full gap-5 rounded-lg border border-dashed p-3 shadow-sm md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                  {tab.tasks.map((task) => (
                    <TaskCard key={task.id} task={task} readOnly={!can("write")} />
                  ))}
                </div>
              )}
            </TabsContent>
          ))}
        </Tabs>
      </main>
    </div>
  );
}
