/* eslint-disable react/no-unknown-property */
import ModeToggle from "@/components/custom/mode-toggle";
import TaskCard from "@/components/custom/task-card";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getBoards, getTasksByMonth } from "@/http/api";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarCheck,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  Menu,
} from "lucide-react";
import { useState } from "react";
import { Link, NavLink } from "react-router-dom";

const Home = () => {
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth() + 1); // 0-indexed
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());

  const handleNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentMonth(1);
      setCurrentYear(currentYear + 1);
    } else {
      setCurrentMonth(currentMonth + 1);
    }
  };

  const handlePrevMonth = () => {
    if (currentMonth === 1) {
      setCurrentMonth(12);
      setCurrentYear(currentYear - 1);
    } else {
      setCurrentMonth(currentMonth - 1);
    }
  };

  const monthNames = [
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

  const formattedMonthYear = `${monthNames[currentMonth - 1]} ${currentYear}`;

  const fetchTasks = async () => {
    return getTasksByMonth(currentMonth, currentYear);
  };
  const query = useQuery({
    queryKey: ["tasks", currentMonth, currentYear],
    queryFn: fetchTasks,
  });

  const { data } = useQuery({
    queryKey: ["boards"],
    queryFn: getBoards,
    staleTime: "300000",
  });
  const tasks = query?.data?.data?.tasks;
  return (
    <div className="flex flex-col">
      {/* HEADER */}
      <header className="flex h-14 items-center gap-4 border-b bg-muted/40 px-4 lg:h-[60px] lg:px-6">
        <Sheet>
          <SheetTrigger asChild>
            <Button
              variant="outline"
              size="icon"
              className="shrink-0 md:hidden"
            >
              <Menu className="h-5 w-5" />
              <span className="sr-only">Toggle navigation menu</span>
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="flex flex-col">
            <nav className="grid gap-2 text-lg font-medium">
              <Link
                to="/"
                className="flex items-center gap-2 text-lg font-semibold px-3 mb-4"
              >
                <CalendarCheck2 className="h-6 w-6" />
                <span>Task Planner</span>
              </Link>

              {data?.data?.boards.map((board) => {
                return (
                  <NavLink
                    key={board.id}
                    to={`/${board.id}`}
                    className="flex hover:bg-primary items-center gap-3 rounded-lg px-3 py-2  transition-all my-1 hover:text-white capitalize"
                  >
                    <CalendarCheck className="h-4 w-4" />
                    {board.name}
                  </NavLink>
                );
              })}
            </nav>
          </SheetContent>
        </Sheet>
        <div className="w-full flex-1 font-semibold"></div>
        <ModeToggle />
      </header>
      {/* END OF HEADER */}
      <div className="p-4 self-end flex space-x-3 items-center">
        <Button onClick={handlePrevMonth} className="text-white " size="icon">
          <ChevronLeft />
        </Button>
        <span className="text-lg font-medium">{formattedMonthYear}</span>
        <Button onClick={handleNextMonth} className="text-white " size="icon">
          <ChevronRight />
        </Button>
      </div>

      <main className="flex w-full p-4">
        <Tabs defaultValue="all" className="w-full">
          <TabsList className="w-full">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="todo">Todo</TabsTrigger>
            <TabsTrigger value="inprogress">Inprogress</TabsTrigger>
            <TabsTrigger value="done">Done</TabsTrigger>
          </TabsList>
          <TabsContent value="all">
            <div
              className="mywrapper gap-5 grid md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 p-3 rounded-lg border border-dashed shadow-sm w-ful"
              x-chunk="dashboard-02-chunk-1"
            >
              {tasks?.map((task) => {
                return <TaskCard key={task.id} task={task} />;
              })}
            </div>
          </TabsContent>
          <TabsContent value="todo">
            <div
              className="mywrapper gap-5 grid md:grid-cols-2 lg:grid-cols-3 2xl::grid-cols-4 p-3 rounded-lg border border-dashed shadow-sm"
              x-chunk="dashboard-02-chunk-1"
            >
              {tasks
                ?.filter((task) => task.status === "todo")
                ?.map((task) => {
                  return <TaskCard key={task.id} task={task} />;
                })}
            </div>
          </TabsContent>
          <TabsContent value="inprogress">
            <div
              className="mywrapper gap-5 grid md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 p-3 rounded-lg border border-dashed shadow-sm"
              x-chunk="dashboard-02-chunk-1"
            >
              {tasks
                ?.filter((task) => task.status === "inprogress")
                ?.map((task) => {
                  return <TaskCard key={task.id} task={task} />;
                })}
            </div>
          </TabsContent>
          <TabsContent value="done">
            <div
              className="mywrapper gap-5 grid md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 p-3 rounded-lg border border-dashed shadow-sm"
              x-chunk="dashboard-02-chunk-1"
            >
              {tasks
                ?.filter((task) => task.status === "done")
                ?.map((task) => {
                  return <TaskCard key={task.id} task={task} />;
                })}
            </div>
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
};

export default Home;
