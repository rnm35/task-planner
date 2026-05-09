import {
  createBoard,
  deleteBoard,
  deleteTasksByBoardId,
  getBoard,
  getBoards,
  updateBoard,
} from "../config/database.js";

class BoardController {
  async create(req, res) {
    const { name } = req.body;
    try {
      const board = await createBoard(name);
      return res.status(201).json(board);
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async getAll(req, res) {
    try {
      const boards = await getBoards();
      const total = boards.length;
      return res.status(200).json({
        boards,
        total,
      });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async getSingle(req, res) {
    const { id } = req.params;
    try {
      const board = await getBoard(id);
      if (!board) {
        return res.status(404).json({ message: "Board not found" });
      }
      return res.status(200).json(board);
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async delete(req, res) {
    const { id } = req.params;
    try {
      const affectedRows = await deleteBoard(id);
      if (affectedRows === 0) {
        return res.status(404).json({ message: "Board not found" });
      }
      return res.status(204).json({
        message: "Board deleted successfully",
      });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async update(req, res) {
    const { id } = req.params;
    const { name } = req.body;
    try {
      const affectedRows = await updateBoard(id, name);
      if (affectedRows === 0) {
        return res.status(404).json({ message: "Board not found" });
      }
      return res.status(200).json({ message: "Board updated successfully" });
    } catch (error) {
      return res.status(500).json({ message: "Internal server error" });
    }
  }

  async clear(req, res) {
    const boardId = req.params.id;
    try {
      const affectedRows = await deleteTasksByBoardId(boardId);
      res.status(200).json({
        message: `${affectedRows} tasks deleted for board ID ${boardId}`,
      });
    } catch (error) {
      console.error("Error deleting tasks:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
}

const boardController = new BoardController();

export default boardController;
