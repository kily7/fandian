# 饭点 App

支持 Android 和 iOS 的菜品管理与随机推荐应用。目前为 **0.1 开发预览版**：浏览器端及本地服务端可运行，Android/iOS 工程已创建，原生安装包尚未构建验收。

## 本地运行

需要 Node.js 24 或以上版本。服务端使用 Node 内置 HTTP 和 SQLite，无须额外数据库服务。Capacitor 与 Prettier 用于原生工程和开发工具。

```powershell
npm ci
Copy-Item .env.example .env
npm start
```

浏览器访问 <http://127.0.0.1:3000>。默认只监听本机；更换端口可修改 `.env` 中的 `PORT`。首次启动自动创建 `data/fandian.sqlite`、数据库结构和 10 道演示菜品。演示菜品的时间、成本和标签仅用于功能验证。

`.env.example` 的 `DEV_SMS=true` 仅用于本地调试：输入测试手机号后，随机验证码会显示并填入表单，不发送真实短信。验证码 5 分钟有效、60 秒限发、最多 5 次校验。真实短信尚未接入；未开启调试模式时登录接口明确返回服务未配置。

不要将调试短信模式用于公开部署。当前应用不是可直接公开上线的完整版本。

```powershell
npm test
npm run check
npm run format:check
npm run build
```

## 已实现

- 手机适配页面：首页随机推荐、菜品库、广场、个人中心。
- 游客浏览系统菜品；登录用户默认合并系统和个人菜品。
- 荤素、多个标签全部匹配、关键词、时间及预算筛选；未知数值不进入相应数值筛选。
- 每次一道、等概率、本轮不重复，条件变化或菜品更新后重建抽取轮次。
- 手机号调试登录、多设备服务端数据同步、双手机号验证码更换绑定、当前设备退出。
- 私人菜品创建、编辑、上下架、软删除、重复链接提示及乐观锁冲突检测。
- 个人标签新增和启停；私人文字做饭记录新增、编辑、删除。
- 菜品与文字记录快照分享、菜品保存副本、转载、评论和两层回复、作者管理及操作日志。
- 来源动态撤回时，关联转载和再次分享副本的公开动态停止展示。
- 四平台来源域名识别和手动补全入口；当前不获取教学内容、不下载第三方视频。

当前不支持媒体上传、转码、真实短信、完整教学内容解析、举报管理端、生产部署、负载验收及原生设备验收。完整范围与后续任务见[开发进度](docs/开发进度.md)。

## 原生工程

使用 Capacitor 7.6.11，工程位于 `android/`、`ios/`，最低目标分别为 Android 10（API 29）与 iOS 15。生成成功不等于已通过原生构建或设备验收。

原生端需先部署可通过 HTTPS 访问的后端，在 `.env` 配置 `FANDIAN_API_URL` 为该服务的 origin（例如 `https://api.example.com`），服务端设置：

```dotenv
ALLOWED_ORIGINS=capacitor://localhost,https://localhost
```

随后执行：

```powershell
npm run mobile:sync
npx cap open android
# iOS 在装有 Xcode、CocoaPods 的 macOS 上执行
npx cap open ios
```

`mobile:sync` 会校验 HTTPS 地址、生成原生资源并同步工程。手机里的 `127.0.0.1` 指向手机自身，不能用作电脑后端地址。直接 `npm run build` 生成的是同源 Web 资源，仅适合 Web 或工程初始化；正式原生打包必须先运行 `mobile:sync`。

当前 Windows 环境未检测到 Java/Android SDK、Xcode 或 CocoaPods，尚未生成 APK、IPA 或 TestFlight 构建。包名 `com.kily7.fandian` 是项目默认值，发行前需核实可用性并配置签名。

## 文档入口

- [当前需求规格说明书](饭点开发_需求规格说明书.md)：V1.1，已同步用户确认，并标明实施默认值。
- [原始需求](饭点开发.md)：保留原文，作为追溯依据。
- [开发进度](docs/开发进度.md)：已完成与剩余范围、验收情况。
- [技术设计与接口](docs/技术设计.md)：数据库、接口与运行限制。

## 版本管理

使用本地 Git 仓库管理，主分支为 `main`。首次提交保留原始需求和用户已填写的确认稿，后续提交记录修订。

常用命令：

```sh
git status
git log --oneline
git diff
git show HEAD
```

远程仓库：<https://github.com/kily7/fandian>。账号凭证、数据库、真实用户数据和上传媒体已通过忽略规则排除，不能提交到仓库。
