import { mkdirSync, cpSync, writeFileSync, readFileSync } from "node:fs";
const native = process.argv.includes("--native");
const apiBase = (process.env.FANDIAN_API_URL || "").replace(/\/$/, "");
if (native) {
  if (!apiBase)
    throw new Error(
      "原生打包需设置 FANDIAN_API_URL 为手机可访问的 HTTPS 服务端地址",
    );
  const url = new URL(apiBase);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  )
    throw new Error("服务端地址必须为不含路径、凭证或参数的 HTTPS origin");
}
mkdirSync("dist", { recursive: true });
cpSync("public", "dist", { recursive: true });
writeFileSync(
  "dist/runtime.js",
  `export const apiBase = ${JSON.stringify(apiBase)};\n`,
);
if (native) {
  const origin = new URL(apiBase).origin;
  const html = readFileSync("dist/index.html", "utf8").replace(
    /<meta charset="UTF-8"\s*\/?>/,
    `<meta charset="UTF-8">\n  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' ${origin}; img-src 'self' data:; base-uri 'none'; form-action 'self'">`,
  );
  writeFileSync("dist/index.html", html);
}
console.log(
  `已生成 dist：${native ? "原生资源" : "Web 资源"}，API ${apiBase || "同源"}`,
);
