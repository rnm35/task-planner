import express from "express";
import cors from "cors";
import { PORT } from "./config/index.js";
import router from "./routes/index.js";

const app = express();
app.use(express.json());
app.use(cors());

app.use("/api", router);

app.listen(PORT, () => {
  console.log(`Server is listening on port ${PORT}`);
});
