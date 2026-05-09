import { Router } from "express";
import boardController from "../controllers/BoardControllers.js";
import taskController from "../controllers/TaskControllers.js";

const router = Router();

router.post("/boards", boardController.create);
router.get("/boards", boardController.getAll);
router.get("/boards/:id", boardController.getSingle);
router.delete("/boards/:id", boardController.delete);
router.put("/boards/:id", boardController.update);
router.delete("/boards/:id/clear", boardController.clear);

router.post("/tasks", taskController.create);
router.get("/tasks/:id", taskController.getSingle);
router.get("/boards/:id/tasks", taskController.getAllByBoardId);
router.delete("/tasks/:id", taskController.delete);
router.put("/tasks/:id", taskController.update);
router.get("/tasks-filter", taskController.getTasksByMonth);

export default router;
