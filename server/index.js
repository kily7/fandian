import { createApp } from "./app.js";
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const app = createApp({
  dbPath: process.env.DATABASE_PATH || "./data/fandian.sqlite",
  devSms: process.env.DEV_SMS === "true",
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .filter(Boolean),
});
app.server.listen(port, host, () =>
  console.log(
    `饭点已启动：http://${host}:${port}（短信调试 ${app.devSms ? "开启" : "关闭"}）`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    app.server.close(() => {
      app.db.close();
      process.exit(0);
    }),
  );
