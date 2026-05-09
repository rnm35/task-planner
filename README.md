# Task Planner

A full-stack **Kanban-style task planner** for organising work across boards. Create multiple dashboards, manage tasks through **To do → In progress → Done**, optionally tag tasks with a **priority signal** (interpretable as mood or workload), sort columns by that signal, and review deadlines in a **month calendar** view with status filters.

Designed as a small, self-contained demo you can run locally: **React + Vite** UI, **Express** API, and **MySQL** persistence.

---

## Why Kanban?

Kanban emphasises **visualising workflow**, **limiting work in progress**, and **iterating on the flow**. This app mirrors that with columns per board, draggable-style mental model (cards per status), and quick filtering so progress stays visible without heavyweight process overhead.

---

## Features

### Boards (dashboards)

- Create, rename, and delete boards  
- **Clear board**: remove all tasks on a board in one action  

### Tasks

- Create tasks with title, description, **due date**, **status**, and **priority** (`low` | `medium` | `high`)  
- Edit or delete tasks  
- Tasks are grouped under each board into **todo**, **inprogress**, and **done**  
- **Per-column priority sort**: order tasks high→low or low→high within each status column (helps surface what feels most urgent or heavy right now)  

### Calendar overview

- Home view shows tasks whose **due date** falls in the selected **month/year**  
- Tabs: **All**, **Todo**, **In progress**, **Done**  

### UX

- Responsive layout (sidebar patterns + mobile sheet navigation)  
- **Light / dark / system** theme toggle  
- Accessible-oriented components via **Radix UI** primitives  
- Forms validated with **Zod** + **React Hook Form**  

---

## Tech stack

| Layer | Technologies |
|--------|----------------|
| **Frontend** | React 18, Vite 5, React Router 6, TanStack Query, Axios, Tailwind CSS, Radix UI, Lucide icons, date-fns |
| **Backend** | Node.js, Express 4, mysql2 (promise pool), CORS, dotenv |
| **Database** | MySQL / MariaDB (see `taskplannerdb.sql`) |

---

## Architecture

```
frontend/     React SPA (Vite). Calls REST API via Axios.
backend/      Express app; `/api` route prefix; MySQL access layer in config/database.js.
taskplannerdb.sql   Schema + sample data for local setup.
```

- REST JSON API under **`/api`** (boards + tasks + month filter).  
- Frontend **`VITE_BACKEND_DOMAIN`** must point at the API base including **`/api`** (see configuration below).

---

## Database model

- **`boards`**: `id`, `name`  
- **`tasks`**: `id`, `title`, `description`, `status` (`todo` \| `inprogress` \| `done`), `priority` (`low` \| `medium` \| `high`), `dueDate`, `board_id`, `createdAt`  

Relationship: **one board → many tasks** (`tasks.board_id` → `boards.id`).

---

## API overview

Base URL: `{BACKEND_ORIGIN}/api`

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/boards` | Create board `{ "name": "..." }` |
| `GET` | `/boards` | List boards |
| `GET` | `/boards/:id` | Get board |
| `PUT` | `/boards/:id` | Rename board `{ "name": "..." }` |
| `DELETE` | `/boards/:id` | Delete board |
| `DELETE` | `/boards/:id/clear` | Delete all tasks on board |
| `POST` | `/tasks` | Create task (body includes `board_id`, `title`, `description`, `status`, `priority`, `dueDate`) |
| `GET` | `/boards/:id/tasks` | Tasks for board, grouped counts + lists by status |
| `GET` | `/tasks/:id` | Single task |
| `PUT` | `/tasks/:id` | Update task fields |
| `DELETE` | `/tasks/:id` | Delete task |
| `GET` | `/tasks-filter?month=MM&year=YYYY` | Tasks with due date in month |

---

## Prerequisites

- **Node.js** 18+ recommended  
- **MySQL** or **MariaDB**  
- A tool to import SQL (CLI, MySQL Workbench, phpMyAdmin, etc.)

---

## Quick start

### 1. Clone and database

1. Create an empty database (example name: `taskplannerdb`).  
2. Import `taskplannerdb.sql` into that database.  
3. Adjust credentials in **`backend/.env`** (see below).

### 2. Backend

```bash
cd backend
npm install
npm run dev
```

Set **`backend/.env`**:

```env
PORT=5000
MYSQL_HOST=127.0.0.1
MYSQL_USER=your_user
MYSQL_PASSWORD=your_password
MYSQL_DATABASE=taskplannerdb
```

The server listens on `PORT` and mounts routes at **`/api`**.

### 3. Frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Create **`frontend/.env`** (or `.env.local`):

```env
VITE_BACKEND_DOMAIN=http://localhost:5000/api
```

Use the same host/port as your backend’s `PORT`, and **always include `/api`** so requests hit `GET http://localhost:5000/api/boards`, etc.

Open the URL Vite prints (typically `http://localhost:5173`).

### 4. Production build (frontend only)

```bash
cd frontend
npm run build
npm run preview   # optional local preview of dist/
```

Serve `frontend/dist/` behind any static host; configure `VITE_BACKEND_DOMAIN` at build time to your deployed API base (still ending in `/api`).

---

## Project scripts

| Location | Command | Purpose |
|----------|---------|---------|
| `backend/` | `npm run dev` | Dev server with nodemon |
| `backend/` | `npm start` | Start with Node |
| `frontend/` | `npm run dev` | Vite dev server |
| `frontend/` | `npm run build` | Production bundle |
| `frontend/` | `npm run lint` | ESLint |

---

## Design notes

- **Priority** is stored as a three-level enum. In the UI it doubles as a simple **“how heavy does this feel right now?”** cue—similar in spirit to mood-aware planning—while staying lightweight and sortable.  
- **Kanban columns** map directly to `status` values returned by the API for predictable behaviour and easy reporting.  
- **Calendar** view is driven by **`dueDate`** (month/year filter), not separate start/end scheduling fields.

---

## Current limitations & natural extensions

This repository is intentionally focused on a **clear CRUD + Kanban demo**.

Roadmap:

- User accounts, authentication, and multi-tenant data isolation  
- Sharing tasks, assignments, or real-time collaboration  
- Server-side validation middleware, structured logging, and automated tests  
- Hosted deployment recipes (Docker, CI, managed MySQL)

---

## Repository layout

```
TaskPlanner/
├── backend/           Express API + MySQL pool
├── frontend/          React (Vite) SPA
├── taskplannerdb.sql  Database dump
├── Instructions.txt   Original run instructions
└── README.md          This file
```

---
