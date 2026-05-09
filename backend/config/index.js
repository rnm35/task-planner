import { config } from "dotenv";

config();

export const { PORT, MYSQL_HOST, MYSQL_USER, MYSQL_PASSWORD, MYSQL_DATABASE } =
  process.env;
