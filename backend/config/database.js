import mysql from "mysql2";
import {
  MYSQL_DATABASE,
  MYSQL_HOST,
  MYSQL_PASSWORD,
  MYSQL_USER,
} from "./index.js";

const pool = mysql
  .createPool({
    host: MYSQL_HOST,
    user: MYSQL_USER,
    password: MYSQL_PASSWORD,
    database: MYSQL_DATABASE,
  })
  .promise();

export const getBoards = async () => {
  const [rows] = await pool.query("SELECT * FROM boards");
  return rows;
};

export const getBoard = async (id) => {
  const [rows] = await pool.query("SELECT * FROM boards WHERE id=?", [id]);
  return rows[0];
};

export const createBoard = async (name) => {
  const result = await pool.query("INSERT INTO boards (name) VALUES (?)", [name]);

  const id = result.insertId;
  const board = await getBoard(id);
  return board;
};

export const deleteBoard = async (id) => {
  const result = await pool.query("DELETE FROM boards WHERE id=?", [id]);
  const affectedRows = result[0].affectedRows;
  return affectedRows;
};

export const updateBoard = async (id, name) => {
  const result = await pool.query("UPDATE boards SET name = ? WHERE id = ?;", [
    name,
    id,
  ]);
  const affectedRows = result[0].affectedRows;
  return affectedRows;
};

export const deleteTasksByBoardId = async (boardId) => {
  const result = await pool.query("DELETE FROM tasks WHERE board_id = ?", [
    boardId,
  ]);
  const affectedRows = result[0].affectedRows;
  return affectedRows;
};

// TASKS
export const getAllTasksByBoardId = async (id) => {
  const [rows] = await pool.query("SELECT * FROM tasks WHERE board_id=?", [id]);
  return rows;
};

export const getTaskById = async (id) => {
  const [rows] = await pool.query("SELECT * FROM tasks WHERE id=?", [id]);
  return rows[0];
};

export const createTask = async (data) => {
  const result = await pool.query("INSERT INTO tasks SET ?", data);

  const id = result[0].insertId;
  const task = await getTaskById(id);
  return task;
};

export const deleteTask = async (id) => {
  const result = await pool.query("DELETE FROM tasks WHERE id=?", [id]);
  const affectedRows = result[0].affectedRows;
  return affectedRows;
};

export const updateTask = async (id, newData) => {
  const result = await pool.query("UPDATE tasks SET ? WHERE id = ?;", [
    newData,
    id,
  ]);
  const affectedRows = result[0].affectedRows;
  return affectedRows;
};

export const filterTasksByMonth = async (month, year) => {
  const query = `
    SELECT *
    FROM tasks
    WHERE YEAR(dueDate) = ? AND MONTH(dueDate) = ?
  `;

  const [rows] = await pool.query(query, [year, month]);
  return rows;
};
