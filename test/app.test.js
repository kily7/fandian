import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../server/app.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
let app, base;
beforeEach(async () => {
  app = createApp({ devSms: true });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
afterEach(async () => {
  await new Promise((resolve) => app.server.close(resolve));
  app.db.close();
});
async function request(
  path,
  { token, method = "GET", data, status = 200 } = {},
) {
  const res = await fetch(base + "/api" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const value = await res.json();
  assert.equal(res.status, status, JSON.stringify(value));
  return value;
}
let phoneIndex = 0;
async function login(
  phone = `1380000${String(++phoneIndex).padStart(4, "0")}`,
) {
  const code = await request("/auth/code", { method: "POST", data: { phone } });
  return request("/auth/login", {
    method: "POST",
    data: { phone, code: code.debug_code },
  });
}
const dish = (extra = {}) => ({
  name: "测试菜",
  description: "一人份",
  minutes: 20,
  cost: 8,
  primary_id: 1,
  tags: [3, 4],
  ...extra,
});
test("游客只看到上架系统菜品，写入必须登录", async () => {
  const list = await request("/dishes");
  assert.equal(list.total, 10);
  assert.ok(list.items.every((d) => d.source_type === "system"));
  await request("/dishes", { method: "POST", data: dish(), status: 401 });
  await request("/dishes?scope=personal", { status: 401 });
});
test("验证码一次性使用且有限频和错误次数限制", async () => {
  const phone = "13900000000";
  const code = await request("/auth/code", { method: "POST", data: { phone } });
  await request("/auth/code", { method: "POST", data: { phone }, status: 429 });
  await request("/auth/login", {
    method: "POST",
    data: { phone, code: "000000" },
    status: 400,
  });
  await request("/auth/login", {
    method: "POST",
    data: { phone, code: code.debug_code },
  });
  await request("/auth/login", {
    method: "POST",
    data: { phone, code: code.debug_code },
    status: 400,
  });
});
test("个人数据按账号隔离，允许无主分类", async () => {
  const a = await login(),
    b = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish({ primary_id: null }),
  });
  assert.equal(d.primary_id, null);
  await request(`/dishes/${d.id}`, { token: b.token, status: 404 });
  await request(`/dishes/${d.id}`, { status: 404 });
  await request(`/dishes/${d.id}`, {
    token: b.token,
    method: "DELETE",
    status: 404,
  });
  assert.equal(
    (await request("/dishes?scope=personal", { token: b.token })).total,
    0,
  );
});
test("多维度及多个标签同时匹配，数值未知不进入数值筛选", async () => {
  const a = await login();
  await request("/dishes", { token: a.token, method: "POST", data: dish() });
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish({ name: "未知菜", minutes: null, cost: null }),
  });
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish({ name: "单标签菜", tags: [3] }),
  });
  const data = await request(
    "/dishes?scope=personal&primary=1&tag=3&tag=4&max_minutes=30&max_cost=10",
    { token: a.token },
  );
  assert.equal(data.total, 1);
  assert.equal(data.items[0].name, "测试菜");
});
test("随机抽取本轮不重复、抽完返回状态、重开及换条件重置", async () => {
  const seen = new Set();
  for (let i = 0; i < 10; i++) {
    const r = await request("/random", {
      method: "POST",
      data: { client_id: "round-test", filters: "scope=system" },
    });
    assert.ok(r.dish);
    assert.ok(!seen.has(r.dish.id));
    seen.add(r.dish.id);
  }
  const done = await request("/random", {
    method: "POST",
    data: { client_id: "round-test", filters: "scope=system" },
  });
  assert.equal(done.exhausted, true);
  const again = await request("/random", {
    method: "POST",
    data: { client_id: "round-test", filters: "scope=system", restart: true },
  });
  assert.ok(again.dish);
  const none = await request("/random", {
    method: "POST",
    data: { client_id: "round-test", filters: "max_minutes=1" },
  });
  assert.equal(none.total, 0);
  assert.equal(none.dish, null);
});
test("修改采用版本校验，下架和软删除不参与推荐", async () => {
  const a = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  await request(`/dishes/${d.id}`, {
    token: a.token,
    method: "PUT",
    data: dish({ version: d.version, status: "inactive" }),
  });
  await request(`/dishes/${d.id}`, {
    token: a.token,
    method: "PUT",
    data: dish({ version: d.version }),
    status: 409,
  });
  assert.equal(
    (await request("/dishes?scope=personal", { token: a.token })).total,
    0,
  );
  assert.equal(
    (await request("/dishes?scope=personal&manage=true", { token: a.token }))
      .total,
    1,
  );
  await request(`/dishes/${d.id}`, { token: a.token, method: "DELETE" });
  await request(`/dishes/${d.id}`, { token: a.token, status: 404 });
});
test("拒绝非法金额、时长、外部分类及脚本链接", async () => {
  const a = await login(),
    b = await login();
  const tag = await request("/categories", {
    token: b.token,
    method: "POST",
    data: { name: "其他账号标签" },
  });
  for (const extra of [
    { cost: -1 },
    { cost: 1.234 },
    { minutes: 1.5 },
    { minutes: 0 },
    { tags: [tag.id] },
    { primary_id: 3 },
    { source_url: "javascript:alert(1)" },
    { name: " " },
  ])
    await request("/dishes", {
      token: a.token,
      method: "POST",
      data: dish(extra),
      status: 400,
    });
});
test("停用的个人标签无法筛选或新增关联", async () => {
  const a = await login();
  const c = await request("/categories", {
    token: a.token,
    method: "POST",
    data: { name: "晚餐" },
  });
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish({ tags: [c.id] }),
  });
  await request(`/categories/${c.id}`, {
    token: a.token,
    method: "PATCH",
    data: { status: "inactive" },
  });
  assert.equal(
    (await request(`/dishes?scope=personal&tag=${c.id}`, { token: a.token }))
      .total,
    0,
  );
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish({ tags: [c.id] }),
    status: 400,
  });
});
test("重复链接明确报冲突，用户确认后允许重复创建", async () => {
  const a = await login(),
    data = dish({ source_url: "https://v.douyin.com/example/" });
  await request("/dishes", { token: a.token, method: "POST", data });
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data,
    status: 409,
  });
  await request("/dishes", {
    token: a.token,
    method: "POST",
    data: { ...data, allow_duplicate: true },
  });
});
test("文字记录保持私有，仅主动分享快照可见", async () => {
  const a = await login(),
    b = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  const r = await request(`/dishes/${d.id}/records`, {
    token: a.token,
    method: "POST",
    data: { content: "我的私人笔记" },
  });
  await request(`/dishes/${d.id}/records`, { token: b.token, status: 404 });
  await request(`/records/${r.id}`, {
    token: b.token,
    method: "DELETE",
    status: 404,
  });
  const p = await request("/posts", {
    token: a.token,
    method: "POST",
    data: { kind: "record", target_id: r.id, title: "今天的饭" },
  });
  assert.equal(p.snapshot.content, "我的私人笔记");
  await request(`/records/${r.id}`, {
    token: a.token,
    method: "PUT",
    data: { content: "修改后的笔记", version: r.version },
  });
  assert.equal(
    (await request(`/posts/${p.id}`)).snapshot.content,
    "我的私人笔记",
  );
});
test("发布快照独立于原菜品编辑，转载来源撤回后不可见", async () => {
  const a = await login(),
    b = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  const p = await request("/posts", {
    token: a.token,
    method: "POST",
    data: { kind: "dish", target_id: d.id, title: "一道好菜" },
  });
  const repost = await request(`/posts/${p.id}/repost`, {
    token: b.token,
    method: "POST",
    data: { content: "喜欢" },
  });
  await request(`/dishes/${d.id}`, {
    token: a.token,
    method: "PUT",
    data: dish({ version: d.version, name: "改名" }),
  });
  assert.equal((await request(`/posts/${p.id}`)).snapshot.name, "测试菜");
  await request(`/posts/${p.id}`, { token: a.token, method: "DELETE" });
  await request(`/posts/${repost.id}`, { status: 404 });
});
test("评论及回复权限、跨动态回复限制、发布者管理和级联隐藏", async () => {
  const a = await login(),
    b = await login(),
    c = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  const p = await request("/posts", {
    token: a.token,
    method: "POST",
    data: { kind: "dish", target_id: d.id, title: "评论测试" },
  });
  const p2 = await request("/posts", {
    token: a.token,
    method: "POST",
    data: { kind: "dish", target_id: d.id, title: "另一个动态" },
  });
  const root = await request(`/posts/${p.id}/comments`, {
    token: b.token,
    method: "POST",
    data: { content: "好吃" },
  });
  await request(`/posts/${p.id}/comments`, {
    token: c.token,
    method: "POST",
    data: { content: "同意", reply_id: root.id },
  });
  await request(`/posts/${p2.id}/comments`, {
    token: c.token,
    method: "POST",
    data: { content: "跨动态", reply_id: root.id },
    status: 400,
  });
  await request(`/comments/${root.id}`, {
    token: c.token,
    method: "DELETE",
    status: 403,
  });
  await request(`/comments/${root.id}`, { token: a.token, method: "DELETE" });
  assert.equal((await request(`/posts/${p.id}/comments`)).length, 0);
});
test("链接只做域名识别，不伪造教学数据，不请求外部地址", async () => {
  const a = await login();
  for (const [url, platform] of [
    ["https://v.douyin.com/abc", "抖音"],
    ["https://xhslink.com/abc", "小红书"],
    ["https://v.kuaishou.com/abc", "快手"],
    ["https://channels.weixin.qq.com/abc", "视频号"],
    ["https://douyin.com.evil.example/abc", "其他"],
  ]) {
    const r = await request("/import", {
      token: a.token,
      method: "POST",
      data: { source_url: url },
    });
    assert.equal(r.platform, platform);
    assert.equal(r.status, "manual_required");
    assert.equal(r.cost, null);
  }
});
test("生产默认关闭调试验证码", async () => {
  const production = createApp();
  await new Promise((resolve) =>
    production.server.listen(0, "127.0.0.1", resolve),
  );
  try {
    const res = await fetch(
      `http://127.0.0.1:${production.server.address().port}/api/auth/code`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: "13800000000" }),
      },
    );
    assert.equal(res.status, 503);
  } finally {
    await new Promise((resolve) => production.server.close(resolve));
    production.db.close();
  }
});
test("会话退出只撤销当前令牌，静态页面可访问", async () => {
  const a = await login();
  await request("/auth/logout", { token: a.token, method: "POST" });
  await request("/me", { token: a.token, status: 401 });
  const res = await fetch(base);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /饭点/);
  assert.match(
    res.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
});
test("保存副本保留标签，禁止通过再次发布绕过来源撤回", async () => {
  const a = await login(),
    b = await login();
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  const p = await request("/posts", {
    token: a.token,
    method: "POST",
    data: { kind: "dish", target_id: d.id, title: "来源菜品" },
  });
  const saved = await request(`/posts/${p.id}/save`, {
    token: b.token,
    method: "POST",
  });
  assert.equal(saved.tags.length, 2);
  const shared = await request("/posts", {
    token: b.token,
    method: "POST",
    data: { kind: "dish", target_id: saved.id, title: "分享副本" },
  });
  await request(`/posts/${p.id}`, { token: a.token, method: "DELETE" });
  await request(`/posts/${shared.id}`, { status: 404 });
  await request("/posts", {
    token: b.token,
    method: "POST",
    data: { kind: "dish", target_id: saved.id, title: "试图重新发布" },
    status: 409,
  });
  assert.equal(
    (await request(`/dishes/${saved.id}`, { token: b.token })).name,
    d.name,
  );
});
test("同账号多设备可同步，验证双手机号后更换绑定并撤销其他会话", async () => {
  const a = await login(),
    other = await login();
  const newToken = "test-second-device-token";
  const { createHash } = await import("node:crypto");
  app.db
    .prepare("INSERT INTO session VALUES(?,?,?)")
    .run(
      createHash("sha256").update(newToken).digest("hex"),
      a.user.id,
      Date.now() + 3600000,
    );
  const d = await request("/dishes", {
    token: a.token,
    method: "POST",
    data: dish(),
  });
  assert.equal(
    (await request(`/dishes/${d.id}`, { token: newToken })).name,
    d.name,
  );
  await request("/auth/phone", {
    token: a.token,
    method: "PUT",
    data: {
      phone: other.user.phone,
      current_code: "111111",
      target_code: "111111",
    },
    status: 409,
  });
  app.db.prepare("UPDATE otp SET sent_at=0 WHERE phone=?").run(a.user.phone);
  const current = await request("/auth/code", {
    method: "POST",
    data: { phone: a.user.phone },
  });
  const target = "13700000000";
  const next = await request("/auth/code", {
    method: "POST",
    data: { phone: target },
  });
  const result = await request("/auth/phone", {
    token: a.token,
    method: "PUT",
    data: {
      phone: target,
      current_code: current.debug_code,
      target_code: next.debug_code,
    },
  });
  assert.equal(result.phone, target);
  await request("/me", { token: newToken, status: 401 });
  assert.equal((await request("/me", { token: a.token })).id, a.user.id);
});
test("数据库重启保留数据，迁移及初始化不重复写入", () => {
  const directory = mkdtempSync(join(tmpdir(), "fandian-test-"));
  try {
    const path = join(directory, "test.sqlite");
    const first = createApp({ dbPath: path });
    first.db
      .prepare(
        "INSERT INTO user(phone,nickname) VALUES('13600000000','持久用户')",
      )
      .run();
    first.db.close();
    const second = createApp({ dbPath: path });
    assert.equal(
      second.db.prepare("SELECT COUNT(*) AS n FROM dish").get().n,
      10,
    );
    assert.equal(
      second.db.prepare("SELECT nickname FROM user").get().nickname,
      "持久用户",
    );
    assert.equal(
      second.db.prepare("SELECT COUNT(*) AS n FROM schema_migration").get().n,
      1,
    );
    second.db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("拒绝不受信任的跨站请求", async () => {
  const res = await fetch(base + "/api/categories", {
    headers: { Origin: "https://untrusted.example" },
  });
  assert.equal(res.status, 403);
});
