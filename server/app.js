import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import {
  randomBytes,
  randomInt,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));
const hash = (value) => createHash("sha256").update(value).digest("hex");
const now = () => Date.now();
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function ensure(condition, status, message) {
  if (!condition) throw new ApiError(status, message);
}
function text(value, max = 100, required = true) {
  ensure(
    typeof value === "string" || (!required && value == null),
    400,
    "文字格式不正确",
  );
  const result = (value || "").trim();
  ensure(
    (!required || result.length > 0) && result.length <= max,
    400,
    `文字须${required ? "为 1 至" : "不超过"} ${max} 个字符`,
  );
  return result;
}
function number(value, { integer = false, min = 0, max = 1000000 } = {}) {
  if (value === null || value === undefined || value === "") return null;
  ensure(
    typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value)),
    400,
    "数值格式或范围不正确",
  );
  return value;
}
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    ensure(size <= 65536, 413, "请求内容过大");
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    ensure(
      value && !Array.isArray(value) && typeof value === "object",
      400,
      "请求格式错误",
    );
    return value;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(400, "JSON 格式错误");
  }
}

export function createApp({
  dbPath = ":memory:",
  devSms = false,
  allowedOrigins = [],
} = {}) {
  if (dbPath !== ":memory:")
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS schema_migration(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS user(id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS session(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES user(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS otp(phone TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, sent_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS category(id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES user(id), name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('primary','tag')), status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','inactive')));
    CREATE UNIQUE INDEX IF NOT EXISTS category_name_scope ON category(COALESCE(owner_id,0),name);
    CREATE TABLE IF NOT EXISTS dish(id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES user(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', primary_id INTEGER REFERENCES category(id), minutes INTEGER, cost_cents INTEGER, platform TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', version INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, origin_post_id INTEGER);
    CREATE INDEX IF NOT EXISTS dish_owner_status ON dish(owner_id,status,deleted_at);
    CREATE TABLE IF NOT EXISTS dish_category(dish_id INTEGER REFERENCES dish(id), category_id INTEGER REFERENCES category(id), PRIMARY KEY(dish_id,category_id));
    CREATE TABLE IF NOT EXISTS record(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES user(id), dish_id INTEGER REFERENCES dish(id), content TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, deleted_at INTEGER, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS post(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES user(id), kind TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL, snapshot TEXT NOT NULL, origin_id INTEGER REFERENCES post(id), status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS post_status_time ON post(status,created_at);
    CREATE TABLE IF NOT EXISTS comment(id INTEGER PRIMARY KEY, post_id INTEGER REFERENCES post(id), user_id INTEGER REFERENCES user(id), content TEXT NOT NULL, root_id INTEGER REFERENCES comment(id), reply_id INTEGER REFERENCES comment(id), status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS comment_post ON comment(post_id,status);
    CREATE TABLE IF NOT EXISTS moderation_log(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES user(id), target_type TEXT, target_id INTEGER, action TEXT, created_at INTEGER);
    INSERT OR IGNORE INTO schema_migration VALUES(1,CAST(strftime('%s','now') AS INTEGER)*1000);
  `);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  if (!get("SELECT id FROM category LIMIT 1"))
    transaction(() => {
      for (const [name, type] of [
        ["荤菜", "primary"],
        ["素菜", "primary"],
        ["快手", "tag"],
        ["减脂", "tag"],
        ["家常", "tag"],
        ["下饭", "tag"],
      ])
        run("INSERT INTO category(name,type) VALUES(?,?)", name, type);
      const seeds = [
        ["番茄炒蛋", "酸甜开胃，一道熟悉的家常味。", 1, 15, 500, [3, 5]],
        [
          "清炒西兰花",
          "简单清爽，把蔬菜的鲜甜留在盘子里。",
          2,
          12,
          400,
          [3, 4],
        ],
        ["香煎鸡胸肉", "外香里嫩，给忙碌的一天补充能量。", 1, 25, 1200, [4, 5]],
        ["麻婆豆腐", "热气腾腾的一碗，配米饭刚刚好。", 1, 25, 700, [5, 6]],
        ["蒜蓉生菜", "十分钟，也能认真吃一顿饭。", 2, 10, 350, [3, 4]],
        [
          "土豆炖牛肉",
          "慢慢炖出浓郁滋味，适合不赶时间的日子。",
          1,
          75,
          2200,
          [5, 6],
        ],
        ["醋溜土豆丝", "爽脆酸香，厨房里的经典入门菜。", 2, 20, 300, [3, 5, 6]],
        ["清蒸鲈鱼", "清淡鲜美，保留食材本来的味道。", 1, 30, 1800, [4, 5]],
        ["凉拌黄瓜", "清爽解腻，不开火也能做好。", 2, 8, 300, [3, 4]],
        ["香菇炒青菜", "菌菇与绿叶菜，一盘朴素的好味道。", 2, 18, 600, [3, 5]],
      ];
      for (const [name, description, primary, minutes, cost, tags] of seeds) {
        const id = Number(
          run(
            "INSERT INTO dish(name,description,primary_id,minutes,cost_cents,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            name,
            description,
            primary,
            minutes,
            cost,
            now(),
            now(),
          ).lastInsertRowid,
        );
        tags.forEach((tag) =>
          run("INSERT INTO dish_category VALUES(?,?)", id, tag),
        );
      }
    });
  const rounds = new Map();
  const limits = new Map();
  function limit(key, max, duration) {
    const current = now();
    let entry = limits.get(key);
    if (!entry || entry.until <= current) {
      entry = { count: 0, until: current + duration };
      limits.set(key, entry);
    }
    ensure(++entry.count <= max, 429, "操作过于频繁，请稍后重试");
    if (limits.size > 10000)
      for (const [k, v] of limits) if (v.until <= current) limits.delete(k);
  }
  function auth(req, required = false) {
    const token = req.headers.authorization?.replace(/^Bearer /, "");
    const user = token
      ? get(
          "SELECT u.*,s.token_hash FROM session s JOIN user u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?",
          hash(token),
          now(),
        )
      : null;
    if (required) ensure(user, 401, "请先登录");
    return user;
  }
  function categories(user) {
    return all(
      "SELECT * FROM category WHERE owner_id IS NULL OR owner_id=? ORDER BY id",
      user?.id || 0,
    );
  }
  function serializeDish(row) {
    return {
      ...row,
      cost: row.cost_cents == null ? null : row.cost_cents / 100,
      source_type: row.owner_id ? "personal" : "system",
      primary_name: row.primary_id
        ? get("SELECT name FROM category WHERE id=?", row.primary_id)?.name
        : null,
      tags: all(
        "SELECT c.* FROM category c JOIN dish_category dc ON dc.category_id=c.id WHERE dc.dish_id=?",
        row.id,
      ),
    };
  }
  function accessibleDish(id, user, owned = false) {
    const row = get("SELECT * FROM dish WHERE id=? AND deleted_at IS NULL", id);
    ensure(
      row &&
        (owned
          ? row.owner_id === user?.id
          : row.owner_id === user?.id ||
            (!row.owner_id && row.status === "active")),
      404,
      "菜品不存在或无权访问",
    );
    return row;
  }
  function dishInput(b, user) {
    const name = text(b.name);
    const description = text(b.description, 2000, false);
    const minutes = number(b.minutes, { integer: true, min: 1, max: 10080 });
    const cost = number(b.cost, { max: 100000 });
    ensure(
      cost == null || Math.abs(cost * 100 - Math.round(cost * 100)) < 1e-7,
      400,
      "金额最多两位小数",
    );
    const primary =
      b.primary_id == null || b.primary_id === "" ? null : b.primary_id;
    if (primary != null)
      ensure(
        get(
          "SELECT id FROM category WHERE id=? AND owner_id IS NULL AND type='primary' AND status='active'",
          primary,
        ),
        400,
        "主分类不可用",
      );
    ensure(
      Array.isArray(b.tags || []) && (b.tags || []).length <= 30,
      400,
      "标签格式不正确",
    );
    const tags = [...new Set(b.tags || [])];
    for (const id of tags)
      ensure(
        categories(user).some(
          (c) => c.id === id && c.type === "tag" && c.status === "active",
        ),
        400,
        "标签不可用",
      );
    const source = text(b.source_url, 2048, false);
    if (source) {
      try {
        const u = new URL(source);
        ensure(
          ["https:", "http:"].includes(u.protocol) &&
            !u.username &&
            !u.password,
          400,
          "仅支持 HTTP/HTTPS 教学链接",
        );
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError(400, "教学链接格式不正确");
      }
    }
    const status = b.status || "active";
    ensure(["active", "inactive"].includes(status), 400, "状态不正确");
    return {
      name,
      description,
      minutes,
      cost: cost == null ? null : Math.round(cost * 100),
      primary,
      tags,
      source,
      platform: text(b.platform, 40, false),
      status,
    };
  }
  function filtered(search, user) {
    const scope = search.get("scope") || "all";
    ensure(
      ["all", "system", "personal"].includes(scope),
      400,
      "菜品范围不正确",
    );
    if (scope === "personal") ensure(user, 401, "请先登录");
    let rows = all(
      "SELECT * FROM dish WHERE deleted_at IS NULL AND (owner_id IS NULL OR owner_id=?)",
      user?.id || 0,
    ).map(serializeDish);
    rows = rows.filter(
      (d) =>
        (!d.owner_id || d.owner_id === user?.id) &&
        (scope !== "system" || !d.owner_id) &&
        (scope !== "personal" || d.owner_id),
    );
    const manage = search.get("manage") === "true";
    rows = rows.filter(
      (d) => d.status === "active" || (manage && d.owner_id === user?.id),
    );
    const q = (search.get("q") || "").toLocaleLowerCase();
    if (q) rows = rows.filter((d) => d.name.toLocaleLowerCase().includes(q));
    const primary = search.get("primary");
    if (primary)
      rows = rows.filter(
        (d) =>
          String(d.primary_id) === primary &&
          categories(user).some(
            (c) => String(c.id) === primary && c.status === "active",
          ),
      );
    const tags = search.getAll("tag").map(Number);
    if (tags.length)
      rows = rows.filter((d) =>
        tags.every((id) =>
          d.tags.some((c) => c.id === id && c.status === "active"),
        ),
      );
    for (const [key, field, op] of [
      ["max_minutes", "minutes", "max"],
      ["min_minutes", "minutes", "min"],
      ["max_cost", "cost", "max"],
      ["min_cost", "cost", "min"],
    ]) {
      if (search.has(key) && search.get(key) !== "") {
        const value = Number(search.get(key));
        ensure(Number.isFinite(value) && value >= 0, 400, "筛选数值不正确");
        rows = rows.filter(
          (d) =>
            d[field] != null &&
            (op === "max" ? d[field] <= value : d[field] >= value),
        );
      }
    }
    return rows.sort((a, b) => b.id - a.id);
  }
  function visiblePost(id, seen = new Set()) {
    if (seen.has(id) || seen.size >= 100) return null;
    seen.add(id);
    const p = get(
      "SELECT p.*,u.nickname FROM post p JOIN user u ON u.id=p.user_id WHERE p.id=? AND p.status='active'",
      id,
    );
    if (!p || (p.origin_id && !visiblePost(p.origin_id, seen))) return null;
    return { ...p, snapshot: JSON.parse(p.snapshot) };
  }
  async function api(req, url) {
    const path = url.pathname;
    const method = req.method;
    const user = auth(req);
    const needs = () => auth(req, true);
    if (path === "/api/config" && method === "GET")
      return { devSms, mediaEnabled: false, smsEnabled: devSms };
    if (path === "/api/auth/code" && method === "POST") {
      ensure(devSms, 503, "短信服务尚未配置，请联系维护人员");
      const b = await body(req);
      const phone = text(b.phone, 11);
      ensure(/^1\d{10}$/.test(phone), 400, "请输入有效的 11 位手机号");
      limit(`sms:${req.socket.remoteAddress}`, 20, 3600000);
      const old = get("SELECT sent_at FROM otp WHERE phone=?", phone);
      ensure(
        !old || now() - old.sent_at >= 60000,
        429,
        "请 60 秒后再获取验证码",
      );
      const code = String(randomInt(100000, 1000000));
      run(
        "INSERT OR REPLACE INTO otp(phone,code_hash,expires_at,sent_at,attempts) VALUES(?,?,?,?,0)",
        phone,
        hash(phone + code),
        now() + 300000,
        now(),
      );
      return { message: "本地调试验证码，5 分钟内有效", debug_code: code };
    }
    if (path === "/api/auth/login" && method === "POST") {
      const b = await body(req);
      const phone = text(b.phone, 11);
      const code = text(b.code, 6);
      limit(`login:${req.socket.remoteAddress}`, 40, 600000);
      const entry = get("SELECT * FROM otp WHERE phone=?", phone);
      ensure(
        entry && entry.expires_at > now() && entry.attempts < 5,
        400,
        "验证码已失效，请重新获取",
      );
      run("UPDATE otp SET attempts=attempts+1 WHERE phone=?", phone);
      ensure(
        timingSafeEqual(
          Buffer.from(hash(phone + code)),
          Buffer.from(entry.code_hash),
        ),
        400,
        "验证码不正确",
      );
      const result = transaction(() => {
        run("DELETE FROM otp WHERE phone=?", phone);
        run(
          "INSERT OR IGNORE INTO user(phone,nickname) VALUES(?,?)",
          phone,
          `饭友${phone.slice(-4)}`,
        );
        return get("SELECT * FROM user WHERE phone=?", phone);
      });
      const token = randomBytes(32).toString("hex");
      run(
        "INSERT INTO session VALUES(?,?,?)",
        hash(token),
        result.id,
        now() + 30 * 86400000,
      );
      return {
        token,
        user: { id: result.id, nickname: result.nickname, phone: result.phone },
      };
    }
    if (path === "/api/auth/logout" && method === "POST") {
      const u = needs();
      run("DELETE FROM session WHERE token_hash=?", u.token_hash);
      return { ok: true };
    }
    if (path === "/api/auth/phone" && method === "PUT") {
      const u = needs(),
        b = await body(req);
      const target = text(b.phone, 11);
      ensure(
        /^1\d{10}$/.test(target) && target !== u.phone,
        400,
        "请输入不同的有效手机号",
      );
      ensure(
        !get("SELECT id FROM user WHERE phone=?", target),
        409,
        "目标手机号已绑定其他账号，不自动合并数据",
      );
      limit(`bind:${u.id}`, 10, 600000);
      for (const [phone, code] of [
        [u.phone, text(b.current_code, 6)],
        [target, text(b.target_code, 6)],
      ]) {
        const entry = get("SELECT * FROM otp WHERE phone=?", phone);
        ensure(
          entry && entry.expires_at > now() && entry.attempts < 5,
          400,
          "验证码失效，请重新获取",
        );
        run("UPDATE otp SET attempts=attempts+1 WHERE phone=?", phone);
        ensure(
          timingSafeEqual(
            Buffer.from(hash(phone + code)),
            Buffer.from(entry.code_hash),
          ),
          400,
          "当前或新手机号验证码不正确",
        );
      }
      transaction(() => {
        run("UPDATE user SET phone=? WHERE id=?", target, u.id);
        run("DELETE FROM otp WHERE phone IN (?,?)", u.phone, target);
        run(
          "DELETE FROM session WHERE user_id=? AND token_hash<>?",
          u.id,
          u.token_hash,
        );
      });
      return { id: u.id, nickname: u.nickname, phone: target };
    }
    if (path === "/api/me" && method === "GET") {
      const u = needs();
      return { id: u.id, nickname: u.nickname, phone: u.phone };
    }
    if (path === "/api/categories" && method === "GET") return categories(user);
    if (path === "/api/categories" && method === "POST") {
      const u = needs(),
        b = await body(req),
        name = text(b.name, 30);
      ensure(
        !categories(u).some((c) => c.name === name),
        409,
        "分类名称已存在",
      );
      const r = run(
        "INSERT INTO category(owner_id,name,type) VALUES(?,?,'tag')",
        u.id,
        name,
      );
      return get("SELECT * FROM category WHERE id=?", r.lastInsertRowid);
    }
    let match = path.match(/^\/api\/categories\/(\d+)$/);
    if (match && method === "PATCH") {
      const u = needs(),
        id = Number(match[1]),
        b = await body(req);
      ensure(
        get("SELECT id FROM category WHERE id=? AND owner_id=?", id, u.id),
        404,
        "只能管理自己的标签",
      );
      ensure(["active", "inactive"].includes(b.status), 400, "状态不正确");
      run("UPDATE category SET status=? WHERE id=?", b.status, id);
      return { ok: true };
    }
    if (path === "/api/dishes" && method === "GET") {
      const rows = filtered(url.searchParams, user);
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      return {
        items: rows.slice((page - 1) * 20, page * 20),
        total: rows.length,
        page,
      };
    }
    if (path === "/api/dishes" && method === "POST") {
      const u = needs(),
        b = await body(req),
        d = dishInput(b, u);
      if (d.source && !b.allow_duplicate)
        ensure(
          !get(
            "SELECT id FROM dish WHERE owner_id=? AND source_url=? AND deleted_at IS NULL",
            u.id,
            d.source,
          ),
          409,
          "已保存相同链接的菜品，请查看已有菜品或确认重复创建",
        );
      return transaction(() => {
        const id = Number(
          run(
            "INSERT INTO dish(owner_id,name,description,primary_id,minutes,cost_cents,platform,source_url,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            u.id,
            d.name,
            d.description,
            d.primary,
            d.minutes,
            d.cost,
            d.platform,
            d.source,
            d.status,
            now(),
            now(),
          ).lastInsertRowid,
        );
        d.tags.forEach((t) =>
          run("INSERT INTO dish_category VALUES(?,?)", id, t),
        );
        return serializeDish(accessibleDish(id, u));
      });
    }
    match = path.match(/^\/api\/dishes\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      if (method === "GET") return serializeDish(accessibleDish(id, user));
      if (method === "PUT") {
        const u = needs(),
          b = await body(req),
          row = accessibleDish(id, u, true);
        ensure(
          row.version === b.version,
          409,
          "此菜品已在其他设备更新，请刷新后重试",
        );
        const d = dishInput(b, u);
        return transaction(() => {
          run(
            "UPDATE dish SET name=?,description=?,primary_id=?,minutes=?,cost_cents=?,platform=?,source_url=?,status=?,version=version+1,updated_at=? WHERE id=?",
            d.name,
            d.description,
            d.primary,
            d.minutes,
            d.cost,
            d.platform,
            d.source,
            d.status,
            now(),
            id,
          );
          run("DELETE FROM dish_category WHERE dish_id=?", id);
          d.tags.forEach((t) =>
            run("INSERT INTO dish_category VALUES(?,?)", id, t),
          );
          return serializeDish(accessibleDish(id, u));
        });
      }
      if (method === "DELETE") {
        const u = needs();
        accessibleDish(id, u, true);
        run(
          "UPDATE dish SET deleted_at=?,version=version+1 WHERE id=?",
          now(),
          id,
        );
        return { ok: true };
      }
    }
    if (path === "/api/random" && method === "POST") {
      const b = await body(req);
      const query = new URLSearchParams(b.filters || {});
      query.delete("manage");
      const rows = filtered(query, user);
      const client = text(b.client_id, 100);
      const key = `${user?.id || "guest"}:${client}`;
      const fingerprint = JSON.stringify({
        filters: [...query.entries()].sort(),
        ids: rows.map((d) => [d.id, d.version]),
      });
      let round = rounds.get(key);
      if (
        !round ||
        round.fingerprint !== fingerprint ||
        b.restart ||
        round.expires < now()
      )
        round = { fingerprint, seen: new Set(), expires: now() + 3600000 };
      if (rounds.size > 10000)
        for (const [k, v] of rounds) if (v.expires < now()) rounds.delete(k);
      rounds.set(key, round);
      const candidates = rows.filter((d) => !round.seen.has(d.id));
      if (!candidates.length)
        return {
          dish: null,
          total: rows.length,
          remaining: 0,
          exhausted: rows.length > 0,
        };
      const dish = candidates[randomInt(candidates.length)];
      round.seen.add(dish.id);
      return {
        dish,
        total: rows.length,
        remaining: candidates.length - 1,
        exhausted: false,
      };
    }
    match = path.match(/^\/api\/dishes\/(\d+)\/records$/);
    if (match) {
      const u = needs(),
        id = Number(match[1]);
      accessibleDish(id, u, true);
      if (method === "GET")
        return all(
          "SELECT * FROM record WHERE dish_id=? AND user_id=? AND deleted_at IS NULL ORDER BY id DESC",
          id,
          u.id,
        );
      if (method === "POST") {
        const b = await body(req),
          content = text(b.content, 5000);
        const r = run(
          "INSERT INTO record(user_id,dish_id,content,created_at) VALUES(?,?,?,?)",
          u.id,
          id,
          content,
          now(),
        );
        return get("SELECT * FROM record WHERE id=?", r.lastInsertRowid);
      }
    }
    match = path.match(/^\/api\/records\/(\d+)$/);
    if (match) {
      const u = needs(),
        id = Number(match[1]);
      ensure(
        get(
          "SELECT id FROM record WHERE id=? AND user_id=? AND deleted_at IS NULL",
          id,
          u.id,
        ),
        404,
        "记录不存在",
      );
      if (method === "DELETE") {
        run("UPDATE record SET deleted_at=? WHERE id=?", now(), id);
        return { ok: true };
      }
      if (method === "PUT") {
        const b = await body(req),
          content = text(b.content, 5000);
        const result = run(
          "UPDATE record SET content=?,version=version+1 WHERE id=? AND version=?",
          content,
          id,
          b.version,
        );
        ensure(result.changes, 409, "记录已更新，请刷新");
        return get("SELECT * FROM record WHERE id=?", id);
      }
    }
    if (path === "/api/import" && method === "POST") {
      needs();
      const b = await body(req);
      const source = text(b.source_url, 2048);
      let u;
      try {
        u = new URL(source);
      } catch {
        throw new ApiError(400, "请输入完整链接");
      }
      ensure(
        ["https:", "http:"].includes(u.protocol) && !u.username && !u.password,
        400,
        "链接格式不正确",
      );
      const domains = [
        ["douyin.com", "抖音"],
        ["xiaohongshu.com", "小红书"],
        ["xhslink.com", "小红书"],
        ["kuaishou.com", "快手"],
        ["gifshow.com", "快手"],
        ["weixin.qq.com", "视频号"],
      ];
      const platform =
        domains.find(
          ([domain]) =>
            u.hostname === domain || u.hostname.endsWith("." + domain),
        )?.[1] || "其他";
      return {
        source_url: source,
        platform,
        name: "",
        minutes: null,
        cost: null,
        status: "manual_required",
        message:
          "已识别来源平台；内容解析服务尚未接入，请手动补全菜名、耗时与一人份成本。",
      };
    }
    if (path === "/api/posts" && method === "GET") {
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      const items = all(
        "SELECT id FROM post WHERE status='active' ORDER BY id DESC",
      )
        .map((r) => visiblePost(r.id))
        .filter(Boolean);
      return {
        items: items.slice((page - 1) * 20, page * 20),
        total: items.length,
        page,
      };
    }
    if (path === "/api/posts" && method === "POST") {
      const u = needs(),
        b = await body(req);
      limit(`post:${u.id}`, 20, 60000);
      const title = text(b.title),
        content = text(b.content, 2000, false);
      let snapshot,
        kind = b.kind;
      let origin = null;
      if (kind === "dish") {
        snapshot = serializeDish(accessibleDish(b.target_id, u, true));
        origin = snapshot.origin_post_id;
        if (origin)
          ensure(
            visiblePost(origin),
            409,
            "来源动态已不可见，不能再次公开该来源内容",
          );
      } else if (kind === "record") {
        const r = get(
          "SELECT * FROM record WHERE id=? AND user_id=? AND deleted_at IS NULL",
          b.target_id,
          u.id,
        );
        ensure(r, 404, "记录不存在");
        snapshot = {
          content: r.content,
          dish_name: accessibleDish(r.dish_id, u, true).name,
        };
      } else throw new ApiError(400, "分享类型不正确");
      const id = Number(
        run(
          "INSERT INTO post(user_id,kind,title,content,snapshot,origin_id,created_at) VALUES(?,?,?,?,?,?,?)",
          u.id,
          kind,
          title,
          content,
          JSON.stringify(snapshot),
          origin,
          now(),
        ).lastInsertRowid,
      );
      return visiblePost(id);
    }
    match = path.match(/^\/api\/posts\/(\d+)(?:\/(comments|repost|save))?$/);
    if (match) {
      const id = Number(match[1]),
        action = match[2],
        post = visiblePost(id);
      ensure(post, 404, "动态已撤回或不可见");
      if (!action && method === "GET") return post;
      if (!action && method === "DELETE") {
        const u = needs();
        ensure(post.user_id === u.id, 403, "只能撤回自己的动态");
        transaction(() => {
          run("UPDATE post SET status='deleted' WHERE id=?", id);
          run(
            "INSERT INTO moderation_log(user_id,target_type,target_id,action,created_at) VALUES(?,?,?,?,?)",
            u.id,
            "post",
            id,
            "delete",
            now(),
          );
        });
        return { ok: true };
      }
      if (action === "comments" && method === "GET")
        return all(
          "SELECT c.*,u.nickname FROM comment c JOIN user u ON u.id=c.user_id WHERE c.post_id=? AND c.status='active' AND (c.root_id IS NULL OR EXISTS(SELECT 1 FROM comment root WHERE root.id=c.root_id AND root.status='active')) ORDER BY c.id",
          id,
        );
      if (action === "comments" && method === "POST") {
        const u = needs(),
          b = await body(req);
        limit(`comment:${u.id}`, 30, 60000);
        const content = text(b.content, 500);
        let root = null,
          reply = null;
        if (b.reply_id) {
          const parent = get(
            "SELECT * FROM comment WHERE id=? AND post_id=? AND status='active'",
            b.reply_id,
            id,
          );
          ensure(parent, 400, "回复目标已不可见");
          root = parent.root_id || parent.id;
          ensure(
            get("SELECT id FROM comment WHERE id=? AND status='active'", root),
            400,
            "评论已删除",
          );
          reply = parent.id;
        }
        const r = run(
          "INSERT INTO comment(post_id,user_id,content,root_id,reply_id,created_at) VALUES(?,?,?,?,?,?)",
          id,
          u.id,
          content,
          root,
          reply,
          now(),
        );
        return get("SELECT * FROM comment WHERE id=?", r.lastInsertRowid);
      }
      if (action === "repost" && method === "POST") {
        const u = needs();
        ensure(post.kind !== "record", 400, "首期仅支持转载菜品");
        const b = await body(req);
        const newId = Number(
          run(
            "INSERT INTO post(user_id,kind,title,content,snapshot,origin_id,created_at) VALUES(?,'repost',?,?,?,?,?)",
            u.id,
            text(b.title || post.title),
            text(b.content, 2000, false),
            JSON.stringify(post.snapshot),
            id,
            now(),
          ).lastInsertRowid,
        );
        return visiblePost(newId);
      }
      if (action === "save" && method === "POST") {
        const u = needs();
        ensure(post.kind !== "record", 400, "该动态不是菜品");
        const s = post.snapshot;
        const existing = get(
          "SELECT id FROM dish WHERE owner_id=? AND origin_post_id=? AND deleted_at IS NULL",
          u.id,
          id,
        );
        ensure(!existing, 409, "已保存此菜品");
        return transaction(() => {
          const dishId = Number(
            run(
              "INSERT INTO dish(owner_id,name,description,primary_id,minutes,cost_cents,platform,source_url,origin_post_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
              u.id,
              s.name,
              s.description,
              s.primary_id,
              s.minutes,
              s.cost_cents,
              s.platform,
              s.source_url,
              id,
              now(),
              now(),
            ).lastInsertRowid,
          );
          for (const tag of s.tags || []) {
            if (tag.status !== "active") continue;
            let own = categories(u).find(
              (c) => c.type === "tag" && c.name === tag.name,
            );
            if (!own) {
              const r = run(
                "INSERT INTO category(owner_id,name,type) VALUES(?,?,'tag')",
                u.id,
                tag.name,
              );
              own = get("SELECT * FROM category WHERE id=?", r.lastInsertRowid);
            }
            if (own.status === "active")
              run(
                "INSERT OR IGNORE INTO dish_category VALUES(?,?)",
                dishId,
                own.id,
              );
          }
          return serializeDish(accessibleDish(dishId, u));
        });
      }
    }
    match = path.match(/^\/api\/comments\/(\d+)$/);
    if (match && method === "DELETE") {
      const u = needs(),
        id = Number(match[1]);
      const c = get("SELECT * FROM comment WHERE id=?", id);
      ensure(c, 404, "评论不存在");
      const p = visiblePost(c.post_id);
      ensure(
        p && (c.user_id === u.id || p.user_id === u.id),
        403,
        "无权管理此评论",
      );
      transaction(() => {
        run(
          "UPDATE comment SET status='deleted' WHERE id=? OR root_id=?",
          id,
          id,
        );
        run(
          "INSERT INTO moderation_log(user_id,target_type,target_id,action,created_at) VALUES(?,?,?,?,?)",
          u.id,
          "comment",
          id,
          "delete",
          now(),
        );
      });
      return { ok: true };
    }
    throw new ApiError(404, "接口不存在");
  }
  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self'; img-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        const trusted = origin && allowedOrigins.includes(origin);
        ensure(
          !origin ||
            origin === `http://${req.headers.host}` ||
            origin === `https://${req.headers.host}` ||
            trusted,
          403,
          "不允许跨站请求",
        );
        if (trusted) {
          res.setHeader("Access-Control-Allow-Origin", origin);
          res.setHeader("Vary", "Origin");
        }
        if (req.method === "OPTIONS") {
          res.writeHead(204, {
            "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
            "Access-Control-Allow-Headers": "Authorization,Content-Type",
          });
          res.end();
          return;
        }
        const data = await api(req, url);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(data));
        return;
      }
      ensure(req.method === "GET", 405, "请求方法不支持");
      const files = {
        "/": "index.html",
        "/app.js": "app.js",
        "/style.css": "style.css",
        "/runtime.js": "runtime.js",
      };
      const file = files[url.pathname];
      ensure(file, 404, "页面不存在");
      res.writeHead(200, {
        "Content-Type":
          { html: "text/html", js: "text/javascript", css: "text/css" }[
            extname(file).slice(1)
          ] + "; charset=utf-8",
      });
      res.end(readFileSync(resolve(publicDir, file)));
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(
        JSON.stringify({
          error: status === 500 ? "服务暂时不可用，请重试" : e.message,
        }),
      );
    }
  });
  return { server, db, devSms };
}
