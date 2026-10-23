import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { TASK_STATUSES, type Task, type TaskStatus } from "@taskplanner/shared";
import { GripVertical } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ApiError, errorMessage } from "@/lib/api";
import { useMoveTask } from "@/lib/queries";
import { groupByStatus, previousInColumn, STATUS_LABELS } from "@/lib/tasks";
import TaskCard from "./task-card";

type Columns = Record<TaskStatus, string[]>;

const COLUMN_PREFIX = "column:";
const columnId = (status: TaskStatus) => `${COLUMN_PREFIX}${status}`;

/**
 * The board's three columns with drag and drop (dnd-kit).
 *
 * - Mouse/touch: drag a card by its handle (a 5 px move starts the drag, so a click is a click).
 * - Keyboard: Tab to a card's handle, Space to pick it up, arrow keys to move it (up/down within a
 *   column, left/right across columns), Space to drop, Escape to cancel. Each step is announced
 *   to screen readers with the task's title and where it is.
 *
 * While dragging, the order lives in local state (`dragColumns`) so cards move under the pointer.
 * On drop, the new place is sent as "after task X in column Y", and the move is applied to the
 * query cache optimistically (see useMoveTask).
 */
export default function BoardColumns({
  boardId,
  tasks,
  canWrite,
  draggable,
  renderColumn,
}: {
  boardId: string;
  tasks: Task[];
  /** Editors and owners; viewers see read-only cards. */
  canWrite: boolean;
  /** Off for viewers, and while a column is sorted by priority (the order shown isn't the board's). */
  draggable: boolean;
  /** Lets the page order a column itself (priority sort) when dragging is off. */
  renderColumn?: (status: TaskStatus, tasks: Task[]) => Task[];
}) {
  const move = useMoveTask(boardId);
  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const serverColumns = useMemo(() => {
    const grouped = groupByStatus(tasks);
    return Object.fromEntries(
      TASK_STATUSES.map((status) => [status, grouped[status].map((task) => task.id)]),
    ) as Columns;
  }, [tasks]);

  const [dragColumns, setDragColumns] = useState<Columns | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const columns = dragColumns ?? serverColumns;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** Which column an id (a task or a column itself) belongs to, in the current drag state. */
  const columnOf = (id: UniqueIdentifier, state: Columns): TaskStatus | undefined => {
    const value = String(id);
    if (value.startsWith(COLUMN_PREFIX)) return value.slice(COLUMN_PREFIX.length) as TaskStatus;
    return TASK_STATUSES.find((status) => state[status].includes(value));
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    move.reset();
    setActiveId(String(active.id));
    setDragColumns(serverColumns);
  };

  // Crossing into another column: move the card there now, so the drop position is visible.
  const onDragOver = ({ active, over }: DragOverEvent) => {
    if (!over) return;
    setDragColumns((state) => {
      if (!state) return state;
      const from = columnOf(active.id, state);
      const to = columnOf(over.id, state);
      if (!from || !to || from === to) return state;
      const target = state[to];
      const overIndex = target.indexOf(String(over.id));
      const index = overIndex === -1 ? target.length : overIndex;
      return {
        ...state,
        [from]: state[from].filter((id) => id !== active.id),
        [to]: [...target.slice(0, index), String(active.id), ...target.slice(index)],
      };
    });
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const state = dragColumns;
    setActiveId(null);
    setDragColumns(null);
    const task = byId.get(String(active.id));
    if (!state || !over || !task) return;

    const status = columnOf(active.id, state);
    if (!status) return;
    // Reordering within the column the card is now in.
    let finalColumn = state[status];
    const from = finalColumn.indexOf(task.id);
    const to = finalColumn.indexOf(String(over.id));
    if (to !== -1 && from !== to) finalColumn = arrayMove(finalColumn, from, to);

    const afterId = previousInColumn(finalColumn, task.id);
    const unchanged =
      status === task.status && afterId === previousInColumn(serverColumns[status], task.id);
    if (unchanged) return;
    move.mutate({ task, status, afterId });
  };

  const onDragCancel = () => {
    setActiveId(null);
    setDragColumns(null);
  };

  const titleOf = (id: UniqueIdentifier) => byId.get(String(id))?.title ?? "task";
  const describePlace = (id: UniqueIdentifier | undefined) => {
    if (id === undefined || !dragColumns) return "";
    const status = columnOf(id, dragColumns);
    if (!status) return "";
    const ids = dragColumns[status];
    const position = ids.indexOf(String(id));
    return position === -1
      ? `in ${STATUS_LABELS[status]}`
      : `position ${position + 1} of ${ids.length} in ${STATUS_LABELS[status]}`;
  };
  /**
   * Whether the card is still where it was picked up: over itself, or over its own column while
   * it hasn't left that column. dnd-kit reports that as a drag-over straight after pickup, and
   * announcing it would replace "Picked up …" before a screen reader has said it.
   */
  const stillAtStart = (activeId: UniqueIdentifier, overId: UniqueIdentifier) => {
    const original = byId.get(String(activeId))?.status;
    if (!original) return false;
    const current = dragColumns ? columnOf(activeId, dragColumns) : original;
    return overId === activeId || (overId === columnId(original) && current === original);
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${titleOf(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over && !stillAtStart(active.id, over.id)
        ? `${titleOf(active.id)} is now ${describePlace(over.id)}.`
        : undefined,
    onDragEnd: ({ active, over }) =>
      over ? `Dropped ${titleOf(active.id)}.` : `${titleOf(active.id)} was not moved.`,
    onDragCancel: ({ active }) => `Cancelled. ${titleOf(active.id)} was not moved.`,
  };

  const activeTask = activeId ? byId.get(activeId) : undefined;

  return (
    <>
      {move.isError && (
        <p role="alert" className="text-sm font-medium text-destructive-text">
          {move.error instanceof ApiError && move.error.status === 409
            ? "Someone else changed this board at the same time. It has been refreshed; please try that move again."
            : `Couldn't move the task: ${errorMessage(move.error)}`}
        </p>
      )}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To move a task, press Space to pick it up. Use the arrow keys to move it within " +
              "and between columns, Space to drop it, or Escape to cancel.",
          },
        }}
      >
        <div className="flex flex-1 gap-5 rounded-lg border border-dashed p-3 shadow-sm">
          {TASK_STATUSES.map((status) => {
            const ids = columns[status];
            const columnTasks = ids.map((id) => byId.get(id)).filter((t): t is Task => !!t);
            const shown =
              !draggable && renderColumn ? renderColumn(status, columnTasks) : columnTasks;
            return (
              <Column key={status} status={status} ids={ids}>
                {shown.map((task) => (
                  <SortableTaskCard
                    key={task.id}
                    task={task}
                    canWrite={canWrite}
                    draggable={draggable}
                  />
                ))}
              </Column>
            );
          })}
        </div>
        <DragOverlay>
          {activeTask && <TaskCard task={activeTask} dragHandle={<HandleIcon />} />}
        </DragOverlay>
      </DndContext>
    </>
  );
}

function Column({
  status,
  ids,
  children,
}: {
  status: TaskStatus;
  ids: string[];
  children: ReactNode;
}) {
  // The column itself is a drop target too, so an empty column can receive a card.
  const { setNodeRef } = useDroppable({ id: columnId(status) });
  return (
    <SortableContext id={status} items={ids} strategy={verticalListSortingStrategy}>
      <section
        ref={setNodeRef}
        aria-label={STATUS_LABELS[status]}
        className="min-h-24 flex-1 space-y-3"
      >
        {children}
      </section>
    </SortableContext>
  );
}

function SortableTaskCard({
  task,
  canWrite,
  draggable,
}: {
  task: Task;
  canWrite: boolean;
  draggable: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id, disabled: !draggable });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "opacity-40" : undefined}
    >
      <TaskCard
        task={task}
        readOnly={!canWrite}
        dragHandle={
          draggable ? (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              aria-label={`Move task: ${task.title}`}
              className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
            >
              <HandleIcon />
            </button>
          ) : undefined
        }
      />
    </div>
  );
}

function HandleIcon() {
  return <GripVertical className="h-4 w-4" aria-hidden="true" />;
}
