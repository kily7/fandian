import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, cpSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
const script = fileURLToPath(new URL("../scripts/build.js", import.meta.url));
function build(url, native = true) {
  const directory = mkdtempSync(join(tmpdir(), "fandian-build-"));
  try {
    cpSync(
      fileURLToPath(new URL("../public/", import.meta.url)),
      join(directory, "public"),
      { recursive: true },
    );
    execFileSync(process.execPath, [script, ...(native ? ["--native"] : [])], {
      cwd: directory,
      env: { ...process.env, FANDIAN_API_URL: url },
      stdio: "pipe",
    });
    return {
      html: readFileSync(join(directory, "dist/index.html"), "utf8"),
      runtime: readFileSync(join(directory, "dist/runtime.js"), "utf8"),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
test("原生资源构建必须配置 HTTPS origin", () => {
  for (const url of [
    "",
    "http://example.com",
    "https://example.com/api",
    "https://name:secret@example.com",
    "https://example.com/?a=1",
  ])
    assert.throws(() => build(url));
});
test("原生资源注入 API 地址和精确 CSP 连接来源", () => {
  const result = build("https://api.example.com");
  assert.match(result.runtime, /https:\/\/api\.example\.com/);
  assert.match(result.html, /Content-Security-Policy/);
  assert.match(result.html, /connect-src 'self' https:\/\/api\.example\.com;/);
});
test("Web 资源默认使用同源接口", () => {
  const result = build("", false);
  assert.match(result.runtime, /apiBase = ""/);
  assert.match(result.html, /app.js/);
});
