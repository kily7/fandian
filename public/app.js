import { apiBase } from "./runtime.js";
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const state = {
  page: "home",
  token: sessionStorage.getItem("fandian-token"),
  user: null,
  categories: [],
  config: {},
  filters: {
    scope: "all",
    primary: "",
    tags: [],
    max_minutes: "",
    max_cost: "",
  },
  result: null,
  libraryPage: 1,
  squarePage: 1,
  q: "",
  scope: "all",
  renderId: 0,
};
const clientId = crypto.randomUUID();
let toastTimer;
function toast(message) {
  $("#toast").textContent = message;
  $("#toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("visible"), 3500);
}
async function api(path, options = {}) {
  const res = await fetch(`${apiBase}/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...options.headers,
    },
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) {
      state.user = null;
      state.token = null;
      sessionStorage.removeItem("fandian-token");
      updateAccount();
    }
    throw new Error(data.error || "请求失败");
  }
  return data;
}
const post = (path, data = {}) =>
  api(path, { method: "POST", body: JSON.stringify(data) });
const date = (value) =>
  new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const food = (d) =>
  d?.primary_id === 2
    ? "🥬"
    : /鱼/.test(d?.name)
      ? "🐟"
      : /鸡/.test(d?.name)
        ? "🍗"
        : /牛|肉/.test(d?.name)
          ? "🥘"
          : /蛋/.test(d?.name)
            ? "🍳"
            : "🍲";
function updateAccount() {
  $("#account").textContent = state.user
    ? `${state.user.nickname} ↗`
    : "游客 · 登录 ↗";
}
function requireLogin(action) {
  if (!state.user) {
    login(action);
    return false;
  }
  return true;
}
function dialog(html) {
  $("#modal-content").innerHTML = html;
  if (!$("#modal").open) $("#modal").showModal();
}
$("#close-modal").onclick = () => $("#modal").close();
$("#modal").addEventListener("click", (e) => {
  if (e.target === $("#modal")) {
    const r = $("#modal").getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      $("#modal").close();
  }
});
function formHandler(form, callback) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const submit = $("[type=submit]", form);
    const error = $(".form-error", form);
    if (error) error.textContent = "";
    if (submit) submit.disabled = true;
    try {
      await callback(new FormData(form));
    } catch (err) {
      if (error) error.textContent = err.message;
      else toast(err.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  });
}
function login(after) {
  dialog(
    `<form id="login-form"><div class="eyebrow">WELCOME TO FANDIAN</div><h2>登录，留住你的拿手菜</h2><p class="muted">你的菜品与做饭记录，将随账号同步。</p>${state.config.devSms ? '<div class="notice">当前为本地开发模式，验证码会显示在本窗口，不会发送真实短信。</div>' : '<div class="notice">短信服务尚未接入，暂时无法登录。你仍可使用游客功能。</div>'}<label>手机号<input name="phone" inputmode="tel" maxlength="11" pattern="1[0-9]{10}" required placeholder="请输入手机号" autocomplete="tel"></label><div class="two"><label>验证码<input name="code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required autocomplete="one-time-code"></label><button type="button" class="secondary" id="send-code" ${!state.config.smsEnabled ? "disabled" : ""}>获取验证码</button></div><div id="code-hint" class="muted" role="status"></div><div class="form-error" role="alert"></div><button class="primary" type="submit">登录 / 注册</button></form>`,
  );
  $("#send-code").onclick = async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const data = await post("/auth/code", { phone: $("[name=phone]").value });
      $("#code-hint").textContent =
        `调试验证码：${data.debug_code}（5 分钟有效）`;
      $("[name=code]").value = data.debug_code;
    } catch (err) {
      $("#code-hint").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
  formHandler($("#login-form"), async (form) => {
    const data = await post("/auth/login", Object.fromEntries(form));
    state.token = data.token;
    state.user = data.user;
    sessionStorage.setItem("fandian-token", data.token);
    state.categories = await api("/categories");
    updateAccount();
    $("#modal").close();
    toast("欢迎回来，今天也好好吃饭");
    await render();
    if (after) await after();
  });
}
$("#account").onclick = () => (state.user ? navigate("me") : login());
$$("[data-page]").forEach(
  (button) => (button.onclick = () => navigate(button.dataset.page)),
);
function navigate(page) {
  state.page = page;
  $$("[data-page]").forEach((b) =>
    b.classList.toggle("active", b.dataset.page === page),
  );
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function intro(kicker, title, subtitle, action = "") {
  return `<section class="intro"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><div class="muted">${subtitle}</div></div>${action || `<div class="date-stamp">${new Date().toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}<br>每一餐，都值得期待。</div>`}</section>`;
}
function card(d) {
  return `<button class="dish-card" data-dish="${d.id}"><div class="dish-art" aria-hidden="true">${food(d)}</div><div class="dish-info"><span class="status">${d.source_type === "system" ? "系统精选" : d.status === "inactive" ? "已下架" : "我的菜品"}</span><h3>${escape(d.name)}</h3><div class="tagline">${escape([d.primary_name, ...d.tags.filter((t) => t.status === "active").map((t) => t.name)].filter(Boolean).join(" · ") || "未分类")}</div><div class="card-meta"><span>◷ ${d.minutes == null ? "耗时未知" : `${d.minutes} 分钟`}</span><span>${d.cost == null ? "成本未知" : `¥ ${d.cost.toFixed(2)} / 人`}</span></div></div></button>`;
}
function bindCards(root = document) {
  $$("[data-dish]", root).forEach(
    (b) =>
      (b.onclick = () =>
        detail(Number(b.dataset.dish)).catch((e) => toast(e.message))),
  );
}
function query(filters = state.filters) {
  const q = new URLSearchParams();
  for (const key of ["scope", "primary", "max_minutes", "max_cost"])
    if (filters[key] !== "") q.set(key, filters[key]);
  filters.tags.forEach((t) => q.append("tag", t));
  return q;
}
function homeMarkup(dishes) {
  const f = state.filters;
  return (
    intro(
      "A LITTLE INSPIRATION FOR YOUR TABLE",
      "今天，想吃点什么？",
      "少一点纠结，多一点好好吃饭的时间。",
    ) +
    `<div class="home-grid"><aside class="panel filters"><div class="panel-head"><h2>给这一餐一点方向</h2><button class="subtle-link" id="clear-filters">重置</button></div><label class="label" for="filter-scope">从哪里选</label><select id="filter-scope"><option value="all">${state.user ? "系统精选 + 我的菜品" : "系统精选"}</option><option value="system">系统精选</option>${state.user ? '<option value="personal">我的菜品</option>' : ""}</select><div class="filter-section"><span class="label">荤素偏好</span><div class="chips"><button class="chip ${!f.primary ? "selected" : ""}" data-primary="">都可以</button>${state.categories
      .filter((c) => c.type === "primary" && c.status === "active")
      .map(
        (c) =>
          `<button class="chip ${String(c.id) === f.primary ? "selected" : ""}" data-primary="${c.id}">${escape(c.name)}</button>`,
      )
      .join(
        "",
      )}</div></div><div class="filter-section"><span class="label">想要的风味 · 同时满足</span><div class="chips">${state.categories
      .filter((c) => c.type === "tag" && c.status === "active")
      .map(
        (c) =>
          `<button class="chip ${f.tags.includes(c.id) ? "selected" : ""}" data-filter-tag="${c.id}">${escape(c.name)}</button>`,
      )
      .join(
        "",
      )}</div></div><div class="filter-section filter-row"><label>最多花几分钟<input id="filter-minutes" type="number" min="1" placeholder="不限" value="${escape(f.max_minutes)}"></label><label>每人预算 / 元<input id="filter-cost" type="number" min="0" step="0.01" placeholder="不限" value="${escape(f.max_cost)}"></label></div><p class="muted small">制作时间包含备菜，费用按一人份估算。</p></aside><section class="hero-card" id="recommendation">${hero()}</section></div><section><div class="section-title"><h2>从这些家常味开始</h2><button class="quiet" id="see-library">全部菜品 ↗</button></div><div class="cards">${dishes.slice(0, 3).map(card).join("")}</div></section>`
  );
}
function hero() {
  const r = state.result,
    d = r?.dish;
  if (r && !d)
    return `<div class="eyebrow">${r.exhausted ? "A TASTY LITTLE ROUND" : "TRY SOMETHING ELSE"}</div><div class="plate">${r.exhausted ? "🍽️" : "🌱"}</div><h2>${r.exhausted ? "这一轮，尝遍啦" : "还没有合适的菜"}</h2><p>${r.exhausted ? `已看完 ${r.total} 道符合条件的菜，重新开始一轮吧。` : "试试放宽时间、预算或标签，让灵感再多一点。"}</p><button class="primary" id="draw">${r.exhausted ? "重新开始一轮 ↻" : "再试一次 ↻"}</button>`;
  return `<div class="eyebrow">${d ? "YOUR NEXT GOOD MEAL" : "LET A GOOD MEAL FIND YOU"}</div><div class="plate">${d ? food(d) : "🍲"}</div><h2>${d ? escape(d.name) : "把选择，交给饭点"}</h2><p>${d ? escape(d.description || "今天就做这道菜，给自己一顿热乎饭。") : "从你喜欢的菜里，抽一份今日灵感。"}</p>${d ? `<div class="chips"><span class="chip">◷ ${d.minutes ?? "未知"} 分钟</span><span class="chip">${d.cost == null ? "成本未知" : `¥ ${d.cost.toFixed(2)} / 人`}</span></div>` : ""}<button class="primary" id="draw">${d ? "换一道试试 ↻" : "今天吃什么？ ↗"}</button>${d ? `<button class="quiet" id="result-detail">看看怎么做 →</button>` : ""}<div class="hero-footer">${d ? `本轮还有 ${r.remaining} 道未抽取${r.total === 1 ? " · 仅一道符合条件" : ""}` : "每次一道 · 等概率 · 本轮不重复"}</div>`;
}
function bindHero() {
  $("#draw").onclick = async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      state.result = await post("/random", {
        filters: query().toString(),
        client_id: clientId,
        restart: !!state.result?.exhausted,
      });
      $("#recommendation").innerHTML = hero();
      bindHero();
    } catch (err) {
      toast(err.message);
    } finally {
      button.disabled = false;
    }
  };
  if ($("#result-detail"))
    $("#result-detail").onclick = () =>
      detail(state.result.dish.id).catch((e) => toast(e.message));
}
async function render() {
  const generation = ++state.renderId;
  const main = $("#main");
  main.innerHTML =
    '<div class="loading" role="status">正在准备这一餐的灵感…</div>';
  try {
    if (state.page === "home") {
      const data = await api("/dishes?scope=system");
      if (generation !== state.renderId) return;
      main.innerHTML = homeMarkup(data.items);
      $("#filter-scope").value = state.filters.scope;
      $("#filter-scope").onchange = (e) => {
        state.filters.scope = e.target.value;
        state.result = null;
      };
      $$("[data-primary]").forEach(
        (b) =>
          (b.onclick = () => {
            state.filters.primary = b.dataset.primary;
            state.result = null;
            render();
          }),
      );
      $$("[data-filter-tag]").forEach(
        (b) =>
          (b.onclick = () => {
            const id = Number(b.dataset.filterTag);
            state.filters.tags = state.filters.tags.includes(id)
              ? state.filters.tags.filter((x) => x !== id)
              : [...state.filters.tags, id];
            state.result = null;
            render();
          }),
      );
      $("#filter-minutes").oninput = (e) => {
        state.filters.max_minutes = e.target.value;
        state.result = null;
      };
      $("#filter-cost").oninput = (e) => {
        state.filters.max_cost = e.target.value;
        state.result = null;
      };
      $("#clear-filters").onclick = () => {
        state.filters = {
          scope: "all",
          primary: "",
          tags: [],
          max_minutes: "",
          max_cost: "",
        };
        state.result = null;
        render();
      };
      $("#see-library").onclick = () => navigate("library");
      bindHero();
      bindCards();
    }
    if (state.page === "library") {
      const data = await api(
        `/dishes?scope=${state.scope}&manage=true&q=${encodeURIComponent(state.q)}&page=${state.libraryPage}`,
      );
      if (generation !== state.renderId) return;
      main.innerHTML =
        intro(
          "YOUR OWN RECIPE COLLECTION",
          "一间随身的小厨房",
          "收好拿手菜，也留住偶然发现的好味道。",
          '<button class="primary" id="add-dish">＋ 添加菜品</button>',
        ) +
        `<form class="toolbar" id="search"><input name="q" aria-label="搜索菜名" placeholder="搜索一道想吃的菜…" value="${escape(state.q)}"><select name="scope" aria-label="菜品范围"><option value="all">全部菜品</option><option value="system">系统精选</option>${state.user ? '<option value="personal">我的菜品</option>' : ""}</select><button class="secondary" type="submit">搜索</button></form><div class="muted">共 ${data.total} 道菜品 · 费用均为一人份估算</div><div class="section-title"></div>${data.items.length ? `<div class="cards library-cards">${data.items.map(card).join("")}</div>` : '<div class="empty">还没找到这道菜<p>换个关键词，或把你的拿手菜加进来。</p></div>'}<div class="page-count"><button class="quiet" id="prev-page" ${data.page <= 1 ? "disabled" : ""}>← 上一页</button>第 ${data.page} 页<button class="quiet" id="next-page" ${data.page * 20 >= data.total ? "disabled" : ""}>下一页 →</button></div>`;
      $("#search select").value = state.scope;
      $("#search").onsubmit = (e) => {
        e.preventDefault();
        state.q = $("#search input").value;
        state.scope = $("#search select").value;
        state.libraryPage = 1;
        render();
      };
      $("#add-dish").onclick = () =>
        requireLogin(() => editDish()) && editDish();
      $("#prev-page").onclick = () => {
        state.libraryPage--;
        render();
      };
      $("#next-page").onclick = () => {
        state.libraryPage++;
        render();
      };
      bindCards();
    }
    if (state.page === "square") {
      const data = await api(`/posts?page=${state.squarePage}`);
      if (generation !== state.renderId) return;
      main.innerHTML =
        intro(
          "LITTLE STORIES, SHARED OVER FOOD",
          "把好味道，分享给同路人",
          "晒一盘拿手菜，聊聊今天的小确幸。",
        ) +
        `<div class="square-feed">${data.items.length ? data.items.map(postCard).join("") : '<div class="empty">广场还很安静 🍃<p>从个人菜品详情分享第一道菜，让这里热闹起来。</p></div>'}<div class="page-count"><button class="quiet" id="prev-posts" ${data.page <= 1 ? "disabled" : ""}>← 上一页</button>第 ${data.page} 页<button class="quiet" id="next-posts" ${data.page * 20 >= data.total ? "disabled" : ""}>下一页 →</button></div></div>`;
      $$("[data-comments]").forEach(
        (b) =>
          (b.onclick = () =>
            comments(Number(b.dataset.comments)).catch((e) =>
              toast(e.message),
            )),
      );
      $$("[data-repost]").forEach(
        (b) =>
          (b.onclick = () =>
            requireLogin(() => repost(Number(b.dataset.repost))) &&
            repost(Number(b.dataset.repost))),
      );
      $$("[data-save]").forEach(
        (b) =>
          (b.onclick = async () => {
            const act = async () => {
              try {
                await post(`/posts/${b.dataset.save}/save`);
                toast("已收进你的菜品库");
              } catch (e) {
                toast(e.message);
              }
            };
            if (requireLogin(act)) await act();
          }),
      );
      $$("[data-withdraw]").forEach(
        (b) =>
          (b.onclick = async () => {
            if (
              !confirm("撤回后，相关转载与评论也将不再公开展示，确定撤回吗？")
            )
              return;
            try {
              await api(`/posts/${b.dataset.withdraw}`, { method: "DELETE" });
              toast("动态已撤回");
              render();
            } catch (e) {
              toast(e.message);
            }
          }),
      );
      $("#prev-posts").onclick = () => {
        state.squarePage--;
        render();
      };
      $("#next-posts").onclick = () => {
        state.squarePage++;
        render();
      };
    }
    if (state.page === "me") {
      if (generation !== state.renderId) return;
      main.innerHTML =
        intro(
          "A PLACE FOR YOUR EVERYDAY TASTE",
          "我的饭点",
          "把日子过好，从认真对待每一餐开始。",
        ) +
        `<section class="profile panel"><div class="profile-header"><div class="avatar">♧</div><h2>${escape(state.user?.nickname || "你好，未来的饭友")}</h2><p class="muted">${state.user ? escape(state.user.phone) : "登录后，建立自己的私人菜品库"}</p>${!state.user ? '<button id="profile-login" class="primary">登录 / 注册</button>' : ""}</div><div class="settings-row"><span>我的菜品库</span><button id="my-library" class="quiet">查看 ↗</button></div><div class="settings-row"><span>标签管理</span><button id="manage-tags" class="quiet">管理 ↗</button></div><div class="settings-row"><span>隐私默认设置</span><span class="muted">私人保存 · 主动公开</span></div><div class="notice">开发预览版 0.1 · 已支持文字记录与分享。图片视频上传、真实短信、手机号更换和管理端仍在开发中。链接导入目前仅识别来源平台。</div>${state.user ? '<button class="secondary" id="logout">退出当前设备</button>' : ""}</section>`;
      if ($("#profile-login")) $("#profile-login").onclick = () => login();
      $("#my-library").onclick = () => {
        const go = () => {
          state.scope = "personal";
          navigate("library");
        };
        if (requireLogin(go)) go();
      };
      $("#manage-tags").onclick = () =>
        requireLogin(tagsDialog) && tagsDialog();
      if ($("#logout"))
        $("#logout").onclick = async () => {
          try {
            await post("/auth/logout");
            state.token = null;
            state.user = null;
            sessionStorage.removeItem("fandian-token");
            state.categories = await api("/categories");
            state.scope = "all";
            state.filters.scope = "all";
            state.filters.tags = [];
            state.result = null;
            updateAccount();
            render();
            toast("已退出当前设备");
          } catch (e) {
            toast(e.message);
          }
        };
    }
    if (state.page === "home") {
      for (const [selector, key] of [
        ["#filter-scope", "scope"],
        ["#filter-minutes", "max_minutes"],
        ["#filter-cost", "max_cost"],
      ]) {
        const change = (e) => {
          state.filters[key] = e.target.value;
          state.result = null;
          $("#recommendation").innerHTML = hero();
          bindHero();
        };
        $(selector)[selector === "#filter-scope" ? "onchange" : "oninput"] =
          change;
      }
    }
    if (state.page === "me" && state.user) {
      $(".profile-header").insertAdjacentHTML(
        "afterend",
        '<div class="settings-row"><span>更换绑定手机号</span><button id="bind-phone" class="quiet">设置 ↗</button></div>',
      );
      $("#bind-phone").onclick = phoneDialog;
      $(".profile .notice").textContent =
        "开发预览版 0.1 · 已支持手机号更换、文字记录与分享。图片视频上传、真实短信和管理端仍在开发中。链接导入目前仅识别来源平台。";
    }
  } catch (e) {
    if (generation === state.renderId) {
      main.innerHTML = `<div class="empty">${escape(e.message)}<p><button id="retry" class="secondary">重新加载</button></p></div>`;
      $("#retry").onclick = render;
    }
  }
}
async function detail(id) {
  const d = await api(`/dishes/${id}`);
  const owned = state.user?.id === d.owner_id;
  const records = owned ? await api(`/dishes/${id}/records`) : [];
  dialog(
    `<div class="detail-icon">${food(d)}</div><span class="eyebrow">${d.owner_id ? "MY LITTLE KITCHEN" : "FANDIAN COLLECTION"}</span><h2>${escape(d.name)}</h2><p class="muted">${escape(d.description || "还没有填写菜品简介")}</p><div class="detail-meta"><span class="status">${escape(d.primary_name || "未分类")}</span>${d.tags
      .filter((t) => t.status === "active")
      .map((t) => `<span class="status">${escape(t.name)}</span>`)
      .join(
        "",
      )}<span class="status">${d.status === "active" ? "已上架" : "已下架"}</span></div><p class="muted">◷ ${d.minutes == null ? "耗时未知" : `${d.minutes} 分钟（含备菜）`}　·　${d.cost == null ? "成本未知" : `¥ ${d.cost.toFixed(2)} / 一人份`}</p>${d.source_url ? `<p class="muted">来源：${escape(d.platform || "其他")} <a href="${escape(d.source_url)}" target="_blank" rel="noopener noreferrer">查看教学 ↗</a></p>` : ""}${owned ? '<div class="actions"><button id="edit" class="secondary">编辑菜品</button><button id="share-dish" class="secondary">分享到广场</button><button id="delete" class="secondary danger">删除</button></div><hr class="divider"><h3>我的做饭记录</h3><p class="muted">仅自己可见，分享时由你选择。</p><form id="record-form"><textarea name="content" required maxlength="5000" placeholder="今天做得怎么样？记下火候、调味和下一次的小改进…"></textarea><div class="form-error" role="alert"></div><button type="submit" class="primary">记下一餐</button></form>' : ""}${records.map((r) => `<div class="record"><small>${date(r.created_at)}</small><p>${escape(r.content)}</p><div class="actions"><button class="quiet" data-share-record="${r.id}">分享记录 ↗</button><button class="quiet" data-edit-record="${r.id}">编辑</button><button class="quiet" data-delete-record="${r.id}">删除</button></div></div>`).join("")}`,
  );
  if (owned) {
    $("#edit").onclick = () => editDish(d);
    $("#share-dish").onclick = () => share("dish", d.id, d.name);
    $("#delete").onclick = async () => {
      if (!confirm("确定删除这道菜？已发布的快照需单独撤回。")) return;
      try {
        await api(`/dishes/${d.id}`, { method: "DELETE" });
        $("#modal").close();
        state.result = null;
        render();
        toast("菜品已删除");
      } catch (e) {
        toast(e.message);
      }
    };
    formHandler($("#record-form"), async (form) => {
      await post(`/dishes/${d.id}/records`, Object.fromEntries(form));
      await detail(d.id);
      toast("这一餐已记下");
    });
    $$("[data-share-record]").forEach(
      (b) =>
        (b.onclick = () =>
          share(
            "record",
            Number(b.dataset.shareRecord),
            `${d.name} · 我的做饭记录`,
          )),
    );
    $$("[data-delete-record]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (!confirm("确定删除这条记录？")) return;
          try {
            await api(`/records/${b.dataset.deleteRecord}`, {
              method: "DELETE",
            });
            await detail(d.id);
          } catch (e) {
            toast(e.message);
          }
        }),
    );
    $$("[data-edit-record]").forEach(
      (b) =>
        (b.onclick = () => {
          const r = records.find((r) => r.id === Number(b.dataset.editRecord));
          dialog(
            `<form id="edit-record-form"><h2>修改做饭记录</h2><textarea name="content" maxlength="5000" required>${escape(r.content)}</textarea><div class="form-error" role="alert"></div><button type="submit" class="primary">保存修改</button></form>`,
          );
          formHandler($("#edit-record-form"), async (form) => {
            await api(`/records/${r.id}`, {
              method: "PUT",
              body: JSON.stringify({
                content: form.get("content"),
                version: r.version,
              }),
            });
            await detail(d.id);
          });
        }),
    );
  }
}
function editDish(d = {}) {
  dialog(
    `<form id="dish-form"><div class="eyebrow">KEEP A GOOD TASTE</div><h2>${d.id ? "编辑拿手菜" : "收下一道好菜"}</h2><label>教学链接（选填）<input name="source_url" type="url" maxlength="2048" value="${escape(d.source_url || "")}" placeholder="粘贴抖音、小红书、快手或视频号链接"></label><button id="recognize" class="secondary" type="button">识别链接来源</button><div id="import-hint" class="muted" role="status"></div><label>菜名<input name="name" required maxlength="100" value="${escape(d.name || "")}" placeholder="例如：番茄炒蛋"></label><label>简介<textarea name="description" maxlength="2000" placeholder="写下这道菜的风味或小诀窍">${escape(d.description || "")}</textarea></label><div class="two"><label>总耗时 / 分钟（含备菜）<input type="number" name="minutes" min="1" max="10080" step="1" value="${d.minutes ?? ""}" placeholder="未知可留空"></label><label>一人份成本 / 元<input type="number" name="cost" min="0" max="100000" step="0.01" value="${d.cost ?? ""}" placeholder="未知可留空"></label></div><div class="two"><label>荤素分类<select name="primary_id"><option value="">未分类</option>${state.categories
      .filter((c) => c.type === "primary" && c.status === "active")
      .map((c) => `<option value="${c.id}">${escape(c.name)}</option>`)
      .join(
        "",
      )}</select></label><label>来源平台<input name="platform" maxlength="40" value="${escape(d.platform || "")}" placeholder="可选"></label></div><label>标签（可多选）<div class="chips">${state.categories
      .filter((c) => c.type === "tag" && c.status === "active")
      .map(
        (c) =>
          `<label class="chip"><input type="checkbox" name="tags" value="${c.id}" ${d.tags?.some((t) => t.id === c.id) ? "checked" : ""}>${escape(c.name)}</label>`,
      )
      .join(
        "",
      )}</div></label><label>菜品状态<select name="status"><option value="active">上架 · 参与我的推荐</option><option value="inactive">下架 · 暂不参与推荐</option></select></label><p class="muted small">保存后仅自己可见，上架不代表发布到广场。</p><div class="form-error" role="alert"></div><button class="primary" type="submit">${d.id ? "保存修改" : "保存到我的菜品库"}</button></form>`,
  );
  $("[name=primary_id]").value = d.primary_id || "";
  $("[name=status]").value = d.status || "active";
  $("#recognize").onclick = async (e) => {
    e.currentTarget.disabled = true;
    try {
      const data = await post("/import", {
        source_url: $("[name=source_url]").value,
      });
      $("[name=platform]").value = data.platform;
      $("#import-hint").textContent = data.message;
    } catch (err) {
      $("#import-hint").textContent = err.message;
    } finally {
      if ($("#recognize")) $("#recognize").disabled = false;
    }
  };
  formHandler($("#dish-form"), async (form) => {
    const data = Object.fromEntries(form);
    data.tags = form.getAll("tags").map(Number);
    data.primary_id = data.primary_id ? Number(data.primary_id) : null;
    data.minutes = data.minutes === "" ? null : Number(data.minutes);
    data.cost = data.cost === "" ? null : Number(data.cost);
    if (d.id) data.version = d.version;
    let saved;
    try {
      saved = await api(d.id ? `/dishes/${d.id}` : "/dishes", {
        method: d.id ? "PUT" : "POST",
        body: JSON.stringify(data),
      });
    } catch (e) {
      if (
        !d.id &&
        e.message.includes("相同链接") &&
        confirm(`${e.message}。仍要重复创建吗？`)
      ) {
        data.allow_duplicate = true;
        saved = await post("/dishes", data);
      } else throw e;
    }
    state.result = null;
    await render();
    await detail(saved.id);
    toast("已保存到你的厨房");
  });
}
function share(kind, id, title) {
  dialog(
    `<form id="share-form"><h2>分享这一餐</h2><p class="muted">将公开标题、说明和本次选中内容的快照，其他私人记录仍仅自己可见。</p><label>标题<input name="title" maxlength="100" required value="${escape(title)}"></label><label>想说的话<textarea name="content" maxlength="2000" placeholder="分享你的做饭心得…"></textarea></label><div class="form-error" role="alert"></div><button type="submit" class="primary">确认公开发布</button></form>`,
  );
  formHandler($("#share-form"), async (form) => {
    await post("/posts", { ...Object.fromEntries(form), kind, target_id: id });
    $("#modal").close();
    navigate("square");
    toast("好味道已分享");
  });
}
function postCard(p) {
  const s = p.snapshot;
  return `<article class="post"><div class="post-head"><div class="avatar">${escape(p.nickname.slice(-1))}</div><div><strong>${escape(p.nickname)}</strong><div class="muted small">${date(p.created_at)}${p.kind === "repost" ? " · 转载" : ""}</div></div></div><h3>${escape(p.title)}</h3>${p.content ? `<p>${escape(p.content)}</p>` : ""}<div class="post-preview">${p.kind === "record" ? `📝 ${escape(s.dish_name)}<p>${escape(s.content)}</p>` : `${food(s)} <strong>${escape(s.name)}</strong><p class="muted">${escape(s.description)}<br>${s.minutes == null ? "耗时未知" : `${s.minutes} 分钟`} · ${s.cost == null ? "成本未知" : `¥ ${s.cost.toFixed(2)} / 人`}</p>`}${p.origin_id ? `<span class="muted small">转载来源：动态 #${p.origin_id}</span>` : ""}</div><div class="actions"><button class="secondary" data-comments="${p.id}">聊一聊</button>${p.kind !== "record" ? `<button class="quiet" data-save="${p.id}">收进菜品库</button><button class="quiet" data-repost="${p.id}">转载 ↗</button>` : ""}${state.user?.id === p.user_id ? `<button class="quiet" data-withdraw="${p.id}">撤回</button>` : ""}</div></article>`;
}
function repost(id) {
  dialog(
    '<form id="repost-form"><h2>转载好味道</h2><p class="muted">将保留来源，原动态撤回后，转载也将停止公开展示。</p><label>附上一句话<textarea name="content" maxlength="2000"></textarea></label><div class="form-error" role="alert"></div><button class="primary" type="submit">确认转载</button></form>',
  );
  formHandler($("#repost-form"), async (form) => {
    await post(`/posts/${id}/repost`, Object.fromEntries(form));
    $("#modal").close();
    navigate("square");
    toast("转载成功");
  });
}
async function comments(id, replyId = null) {
  const [p, list] = await Promise.all([
    api(`/posts/${id}`),
    api(`/posts/${id}/comments`),
  ]);
  const line = (c) =>
    `<div class="record ${c.root_id ? "comment-reply" : ""}"><strong>${escape(c.nickname)}</strong><small> · ${date(c.created_at)}${c.reply_id ? ` · 回复 #${c.reply_id}` : ""}</small><p>${escape(c.content)}</p><button class="quiet" data-reply="${c.id}">回复</button>${state.user && (c.user_id === state.user.id || p.user_id === state.user.id) ? `<button class="quiet" data-delete-comment="${c.id}">删除</button>` : ""}</div>`;
  const arranged = list
    .filter((c) => !c.root_id)
    .map(
      (c) =>
        line(c) +
        list
          .filter((r) => r.root_id === c.id)
          .map(line)
          .join(""),
    )
    .join("");
  dialog(
    `<h2>${escape(p.title)}</h2><div class="comments">${arranged || '<p class="muted">还没有评论，来聊聊这道菜吧。</p>'}</div><hr class="divider">${replyId ? `<p class="muted">正在回复评论 #${replyId} <button class="quiet" id="cancel-reply">取消</button></p>` : ""}<form id="comment-form"><textarea name="content" maxlength="500" required placeholder="${state.user ? "写下你的想法…" : "登录后加入聊天…"}"></textarea><div class="form-error" role="alert"></div><button class="primary" type="submit">${state.user ? (replyId ? "发表回复" : "发表评论") : "登录后评论"}</button></form>`,
  );
  if ($("#cancel-reply")) $("#cancel-reply").onclick = () => comments(id);
  $$("[data-reply]").forEach(
    (b) =>
      (b.onclick = () =>
        comments(id, Number(b.dataset.reply)).catch((e) => toast(e.message))),
  );
  $$("[data-delete-comment]").forEach(
    (b) =>
      (b.onclick = async () => {
        if (!confirm("删除后相关回复也将隐藏，确定删除吗？")) return;
        try {
          await api(`/comments/${b.dataset.deleteComment}`, {
            method: "DELETE",
          });
          await comments(id);
        } catch (e) {
          toast(e.message);
        }
      }),
  );
  formHandler($("#comment-form"), async (form) => {
    if (!state.user) {
      login(() => comments(id, replyId));
      return;
    }
    await post(`/posts/${id}/comments`, {
      content: form.get("content"),
      reply_id: replyId,
    });
    await comments(id);
  });
}
function tagsDialog() {
  dialog(
    `<h2>我的标签</h2><p class="muted">系统标签不可修改；停用个人标签后，不再参与筛选。</p><div>${
      state.categories
        .filter((c) => c.owner_id === state.user?.id)
        .map(
          (c) =>
            `<div class="settings-row"><span>${escape(c.name)} <small class="muted">${c.status === "active" ? "启用中" : "已停用"}</small></span><button class="quiet" data-toggle-tag="${c.id}">${c.status === "active" ? "停用" : "启用"}</button></div>`,
        )
        .join("") || '<p class="muted">还没有个人标签。</p>'
    }</div><hr class="divider"><form id="tag-form"><label>新标签<input name="name" maxlength="30" required placeholder="例如：周末大餐"></label><div class="form-error" role="alert"></div><button class="primary" type="submit">添加标签</button></form>`,
  );
  formHandler($("#tag-form"), async (form) => {
    await post("/categories", Object.fromEntries(form));
    state.categories = await api("/categories");
    tagsDialog();
  });
  $$("[data-toggle-tag]").forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          const c = state.categories.find(
            (c) => c.id === Number(b.dataset.toggleTag),
          );
          await api(`/categories/${c.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              status: c.status === "active" ? "inactive" : "active",
            }),
          });
          state.categories = await api("/categories");
          state.result = null;
          tagsDialog();
        } catch (e) {
          toast(e.message);
        }
      }),
  );
}
function phoneDialog() {
  dialog(
    `<form id="phone-form"><h2>更换绑定手机号</h2><p class="muted">需验证当前手机号与新手机号。更换成功后，其他设备会退出登录，个人数据保留。</p><div class="notice">${state.config.devSms ? "本地调试模式，验证码仅显示在此窗口。" : "真实短信服务尚未接入，暂不可操作。"}</div><div class="two"><label>当前手机号<input name="current_phone" readonly value="${escape(state.user.phone)}"></label><button id="send-current" type="button" class="secondary">验证当前手机号</button></div><label>当前手机号验证码<input name="current_code" required pattern="[0-9]{6}" maxlength="6" inputmode="numeric"></label><div class="two"><label>新手机号<input name="phone" required pattern="1[0-9]{10}" maxlength="11" inputmode="tel"></label><button id="send-target" type="button" class="secondary">验证新手机号</button></div><label>新手机号验证码<input name="target_code" required pattern="[0-9]{6}" maxlength="6" inputmode="numeric"></label><div class="muted" id="phone-hint" role="status"></div><div class="form-error" role="alert"></div><button type="submit" class="primary">确认更换绑定</button></form>`,
  );
  for (const [button, field, code] of [
    ["#send-current", "current_phone", "current_code"],
    ["#send-target", "phone", "target_code"],
  ])
    $(button).onclick = async (e) => {
      e.currentTarget.disabled = true;
      try {
        const response = await post("/auth/code", {
          phone: $(`[name=${field}]`).value,
        });
        $(`[name=${code}]`).value = response.debug_code;
        $("#phone-hint").textContent = "调试验证码已填入，5 分钟内有效。";
      } catch (error) {
        $("#phone-hint").textContent = error.message;
      } finally {
        if ($(button)) $(button).disabled = false;
      }
    };
  formHandler($("#phone-form"), async (form) => {
    state.user = await api("/auth/phone", {
      method: "PUT",
      body: JSON.stringify(Object.fromEntries(form)),
    });
    updateAccount();
    $("#modal").close();
    render();
    toast("手机号已更换，其他设备会话已退出");
  });
}
async function init() {
  try {
    state.config = await api("/config");
    if (state.token) {
      try {
        state.user = await api("/me");
      } catch {
        state.token = null;
        sessionStorage.removeItem("fandian-token");
      }
    }
    state.categories = await api("/categories");
    updateAccount();
    await render();
  } catch (e) {
    $("#main").innerHTML =
      `<div class="empty">暂时无法连接饭点服务<p>${escape(e.message)}</p><button class="secondary" id="retry-init">重新连接</button></div>`;
    $("#retry-init").onclick = init;
  }
}
init();
