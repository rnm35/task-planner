import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_BACKEND_DOMAIN,
  headers: {
    "Content-Type": "application/json",
  },
});

export const getBoards = async () => api.get("/boards");
export const createBoard = async (name) => api.post("/boards", { name });
export const getTasksByBoardId = async (id) => api.get(`/boards/${id}/tasks`);
export const createTask = async (data) => {
  return api.post(`/tasks/`, data);
};
export const updateTask = async (id, data) => {
  console.log("update task data : ", data);
  return api.put(`/tasks/${id}`, data);
};

export const deleteTask = async (id) => api.delete(`/tasks/${id}`);
export const deleteBoard = async (id) => api.delete(`/boards/${id}`);
export const updateBoard = async (id, data) => {
  return api.put(`/boards/${id}`, data);
};

export const clearBoard = async (id) => api.delete(`/boards/${id}/clear`);

export const getTasksByMonth = async (month, year) =>
  api.get(`/tasks-filter?month=${month}&year=${year}`);
