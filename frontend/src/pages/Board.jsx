/* eslint-disable react/no-unknown-property */
import AddNewTaskDialog from "@/components/custom/add-new-task-dialog";
import ModeToggle from "@/components/custom/mode-toggle";
import TaskCard from "@/components/custom/task-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { getBoards, getTasksByBoardId } from "@/http/api";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, CalendarCheck2, Filter, Menu } from "lucide-react";
import { Link, NavLink, useParams } from "react-router-dom";

import BoardActions from "@/components/custom/board-action";

import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const Board = () => {
  const { id } = useParams();
  const fetchTasks = async () => {
    return getTasksByBoardId(id);
  };
  const query = useQuery({ queryKey: ["tasks", id], queryFn: fetchTasks });

  const todo = query?.data?.data?.todo;
  const inprogress = query?.data?.data?.inprogress;
  const done = query?.data?.data?.done;
  const total = query?.data?.data?.total;
  const board_name = query?.data?.data?.board_name;

  // FILTER LOGIC
  const [todoPriorityFilter, setTodoPriorityFilter] = useState("default");
  const [inProgressPriorityFilter, setInProgressPriorityFilter] =
    useState("default");
  const [donePriorityFilter, setDonePriorityFilter] = useState("default");

  const todoTasks = todo?.tasks || [];
  const inProgressTasks = inprogress?.tasks || [];
  const doneTasks = done?.tasks || [];

  const filterTasksByPriority = (tasks, priorityFilter) => {
    switch (priorityFilter) {
      case "default":
        return tasks;
      case "high_to_low":
        return tasks.sort((a, b) => {
          const priorityOrder = { low: 1, medium: 2, high: 3 };
          return priorityOrder[b.priority] - priorityOrder[a.priority];
        });
      case "low_to_high":
        return tasks.sort((a, b) => {
          const priorityOrder = { low: 1, medium: 2, high: 3 };
          return priorityOrder[a.priority] - priorityOrder[b.priority];
        });
      default:
        return tasks;
    }
  };

  const filteredTodoTasks = filterTasksByPriority(
    todoTasks,
    todoPriorityFilter
  );
  const filteredInProgressTasks = filterTasksByPriority(
    inProgressTasks,
    inProgressPriorityFilter
  );
  const filteredDoneTasks = filterTasksByPriority(
    doneTasks,
    donePriorityFilter
  );

  const { data } = useQuery({
    queryKey: ["boards"],
    queryFn: getBoards,
    staleTime: "300000",
  });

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
        <div className="w-full flex-1 font-semibold">{board_name}</div>
        <ModeToggle />
        {/* ADD NEW TASK */}
        <AddNewTaskDialog id={id} />
        {/* MORE ACTIONS */}
        <BoardActions id={id} board_name={board_name} />
      </header>
      {/* END OF HEADER */}

      <main className="flex flex-1 flex-col gap-4 p-4 lg:gap-6 lg:p-6 ">
        <div className="flex items-center uppercase gap-3">
          <div className="flex-1 flex  justify-between  space-x-2 items-center">
            <Badge variant="secondary" className="px-4 py-2">
              <div className="h-4 w-4 rounded-full bg-yellow-500 mr-2"></div>
              Todo ({todo?.total ? todo?.total : 0})
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="bg-transparent hover:bg-transparent w-fit">
                  <Badge
                    className="text-white cursor-pointer bg-yellow-500  hover:bg-yellow-600  px-5 py-1"
                    size="icon"
                  >
                    <Filter className="h-5 w-5" />
                  </Badge>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel>Filter by priority</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                  value={todoPriorityFilter}
                  onValueChange={setTodoPriorityFilter}
                >
                  <DropdownMenuRadioItem value="high_to_low">
                    High to Low
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="low_to_high">
                    Low to High
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex-1 flex justify-between  space-x-2 items-center">
            <Badge variant="secondary" className="px-4 py-2">
              <div className="h-4 w-4 rounded-full bg-pink-500 mr-2"></div>
              In progress ({inprogress?.total ? inprogress?.total : 0})
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="bg-transparent hover:bg-transparent w-fit">
                  <Badge
                    className="text-white cursor-pointer bg-pink-500  hover:bg-pink-600  px-5 py-1"
                    size="icon"
                  >
                    <Filter className="h-5 w-5" />
                  </Badge>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel>Filter by priority</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                  value={inProgressPriorityFilter}
                  onValueChange={setInProgressPriorityFilter}
                >
                  <DropdownMenuRadioItem value="high_to_low">
                    High to Low
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="low_to_high">
                    Low to High
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex-1 flex  justify-between space-x-2 items-center">
            <Badge variant="secondary" className="px-4 py-2">
              <div className="h-4 w-4 rounded-full bg-green-500 mr-2"></div>
              Done ({done?.total ? done?.total : 0})
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="bg-transparent hover:bg-transparent w-fit">
                  <Badge
                    className="text-white cursor-pointer bg-green-500  hover:bg-green-600  px-5 py-1"
                    size="icon"
                  >
                    <Filter className="h-5 w-5" />
                  </Badge>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuLabel>Filter by priority</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup
                  value={donePriorityFilter}
                  onValueChange={setDonePriorityFilter}
                >
                  <DropdownMenuRadioItem value="high_to_low">
                    High to Low
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem value="low_to_high">
                    Low to High
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {total !== 0 && (
          <div
            className="mywrapper gap-5 flex flex-1 p-3 rounded-lg border border-dashed shadow-sm"
            x-chunk="dashboard-02-chunk-1"
          >
            <div className="flex-1 space-y-3">
              {filteredTodoTasks?.map((task) => {
                return <TaskCard key={task.id} task={task} board_id={id} />;
              })}
            </div>
            <div className="flex-1 space-y-3">
              {filteredInProgressTasks?.map((task) => {
                return <TaskCard key={task.id} task={task} board_id={id} />;
              })}
            </div>
            <div className="flex-1 space-y-3">
              {filteredDoneTasks?.map((task) => {
                return <TaskCard key={task.id} task={task} board_id={id} />;
              })}
            </div>
          </div>
        )}
        {total === 0 && (
          <div className="flex flex-col items-center gap-1 text-center my-16 space-y-3">
            <h3 className="text-2xl font-bold tracking-tight">
              You have no task
            </h3>
            <p className="text-sm text-muted-foreground">
              You can add tastks in this board by clicking on bottom button.
            </p>
            <AddNewTaskDialog id={id} />
          </div>
        )}
      </main>
    </div>
  );
};

export default Board;
