import {
  createTask,
  deleteTask,
  filterTasksByMonth,
  getAllTasksByBoardId,
  getBoard,
  getTaskById,
  updateTask,
} from "../config/database.js";

class TaskController {
  async create(req, res) {
    const { title, description, status, priority, dueDate, board_id } =
      req.body;
    console.log(req.body);
    try {
      const task = await createTask({
        title,
        description,
        status,
        priority,
        dueDate,
        board_id,
      });
      return res.status(201).json(task);
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async getAllByBoardId(req, res) {
    const { id } = req.params;
    try {
      const board = await getBoard(id);
      if (!board) {
        return res.status(404).json({ message: "Board not found" });
      }
      const tasks = await getAllTasksByBoardId(id);
      const categorizedTasks = {
        total: tasks.length,
        board_name: board?.name,
        todo: { total: 0, tasks: [] },
        inprogress: { total: 0, tasks: [] },
        done: { total: 0, tasks: [] },
      };

      tasks.forEach((task) => {
        if (task.status === "todo") {
          categorizedTasks.todo.total++;
          categorizedTasks.todo.tasks.push(task);
        } else if (task.status === "inprogress") {
          categorizedTasks.inprogress.total++;
          categorizedTasks.inprogress.tasks.push(task);
        } else if (task.status === "done") {
          categorizedTasks.done.total++;
          categorizedTasks.done.tasks.push(task);
        }
      });
      return res.status(200).json(categorizedTasks);
    } catch (error) {
      console.log(error);
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async getSingle(req, res) {
    const { id } = req.params;
    try {
      const task = await getTaskById(id);
      if (!task) {
        return res.status(404).json({ message: "Task not found" });
      }
      return res.status(200).json(task);
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async delete(req, res) {
    const { id } = req.params;
    try {
      const affectedRows = await deleteTask(id);
      if (affectedRows === 0) {
        return res.status(404).json({ message: "Task not found" });
      }
      return res.status(204).json({
        message: "Task deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async update(req, res) {
    const { id } = req.params;
    const { title, description, status, priority, dueDate } = req.body;
    console.log("request body");
    console.log(req.body);
    try {
      const affectedRows = await updateTask(id, {
        title,
        description,
        status,
        priority,
        dueDate,
      });
      if (affectedRows === 0) {
        return res.status(404).json({ message: "Task not found" });
      }
      return res.status(200).json({ message: "Task updated successfully" });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async getTasksByMonth(req, res) {
    const month = parseInt(req.query.month);
    const year = parseInt(req.query.year);

    if (month < 1 || month > 12 || year < 1000) {
      return res.status(400).json({ message: "Invalid month or year" });
    }

    try {
      const result = await filterTasksByMonth(month, year);
      return res.status(200).json({
        tasks: result,
        total: result.length,
      });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }
}

const taskController = new TaskController();

export default taskController;
