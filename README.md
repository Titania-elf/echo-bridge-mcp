# 回声之桥（Echo Bridge MCP）

面向 **SillyTavern（酒馆）** 的零依赖全栈 Agent MCP 服务。挂载整个酒馆根目录后，AI 可以作为你的酒馆工程管家，帮你**读源码、搓/改插件、提交推送 GitHub、改预设、调美化 CSS、管世界书、编角色卡（V2/V3 PNG）**，原生支持 **Android Termux 手机端固定域名一键启动**。

## 三档权限模式（按需开放）

启动脚本与命令行均支持按需切换权限档位，兼顾日常创作安全与深度开发自由度：

| 模式 | 参数 | 工具数 | 开放范围 | 适用人群 |
| :--- | :--- | :---: | :--- | :--- |
| **创作模式** | `--mode creator` | **24** | 世界书（12）+ 角色卡 PNG（6）+ 预设与主题美化（6）；**不暴露源码与命令行** | 普通玩家、纯设定/写卡/调美化用户 |
| **开发者模式（默认）** | `--mode dev` | **33** | 创作模式全部工具 + 源码工程底座（8）+ 安全插件 Git 提交推送 `st_git_commit_push`（1） | 想读酒馆源码、在手机上搓插件并安全推送 GitHub 的用户 |
| **全权限模式** | `--mode full` 或 `--allow-shell` | **34** | 开发者模式全部工具 + 高阶自定义终端 `st_shell_exec` | 需要运行任意自定义命令的进阶折腾用户 |

## 核心工具一览

### 1. 酒馆源码与插件工程（`dev` / `full` 模式开放）
- `st_workspace_tree` / `st_code_search` / `st_batch_read`：目录树浏览、正则全文搜索、批量按行读片段。
- `st_safe_patch` / `st_write_file` / `st_rollback_last`：精确补丁与新建文件，**每次改动前自动在 `.echo-snapshots/` 生成恢复快照**；`st_safe_patch` 支持 `verify_js: true` 校验 ESM/CJS 语法（报错自动回滚）。
- `st_git_diff` / `st_scoped_exec`：查看 Git Diff，运行安全白名单命令（`node_check`、`npm_build`、`npm_test`、`git_status`、`git_log`）。
- `st_git_commit_push`：**仅限 `public/scripts/extensions/third-party/<插件目录>` 内**执行安全 `add / commit / push`，硬编码禁止 `--force` 强推、禁止暂存敏感文件。
- `st_shell_exec`：仅在 `full` 模式下暴露与启用。

### 2. 预设与主题美化（全模式开放，6 工具）
- `list_presets` / `read_preset` / `update_preset_prompt`：拆解 `OpenAI Settings/*.json`，精准增改/开关单个 Prompt 条目并自动快照。
- `list_themes` / `read_theme_css` / `update_theme_css`：拆出 `themes/*.json` 里的 `custom_css` 与配色变量供 AI 直接编辑并安全写回。

### 3. 世界书与角色卡（全模式开放，18 工具）
- 世界书 CRUD + 多级文件夹 + 批量整理/回滚（12 工具）。
- 角色卡 V2/V3 PNG 元数据读写、多开场白管理、将世界书直嵌 PNG 卡片（6 工具）。

## 内置安全护栏
- **敏感文件硬编码拦截**：禁止读取/列出/写入/提交 `secrets.json`、`.env`、`.env.*`、`.mcp-secret`、`*.pem`、`*.key`、`.git/config` 及酒馆根目录之外的任何路径（含符号链接越界校验）。
- **随机路径密钥鉴权**：自动生成 24 字节随机密钥，仅 `/mcp/<secret>` 可访问。
- **自动回滚快照**：所有文件写入均在 `<酒馆目录>/.echo-snapshots/` 保留最近 40 次快照，改坏一键还原。

## 快速启动

### 电脑端（Windows 一键双击启动，推荐）
下载仓库后，直接双击文件夹里的 **start-windows.bat** 即可打开交互式控制台：
- **零配置自动准备依赖**：未安装 Node.js 时引导安装；选择 **ngrok** 或 **Cloudflare 隧道** 且电脑尚未安装时，自动下载到本目录 .bin/（无需管理员权限）。
- **三合一酒馆目录定位**：1 秒浅层快扫常见位置 + Windows 原生弹窗选文件夹 + 拖入/粘贴路径（选错子目录自动纠正，选一次即记住）。
- **数字主菜单**：1 一键启动（自动将完整 MCP 地址复制到剪贴板）、2 切换连接方式（含「仅本机直连」）与三档权限、3 GitHub 免密推送向导、4 一键更新、5 更换酒馆目录。

### 电脑端手动命令行（Windows / macOS / Linux）
```bash
# 默认开发者模式（33 个工具）
node src/server.mjs --root "F:\LEE\SillyTavern-1.18.0" --port 3789

# 创作模式（24 个工具，仅世界书/角色卡/预设/美化）
node src/server.mjs --root "F:\LEE\SillyTavern-1.18.0" --mode creator

# 全权限模式（34 个工具，开启高阶 Shell）
node src/server.mjs --root "F:\LEE\SillyTavern-1.18.0" --mode full
```

### 手机端（Android Termux 一键固定域名启动）
```bash
git clone https://github.com/Titania-elf/echo-bridge-mcp.git ~/echo-bridge-mcp
cd ~/echo-bridge-mcp && bash start-termux.sh
```
首次运行会自动检测手机上的 `SillyTavern` 目录、注册快捷命令 `echo-bridge`，并交互引导选择：
1. **公网隧道模式**：Cloudflare 临时隧道 / **ngrok 免费静态域名（推荐）** / Cloudflare 固定隧道；
2. **权限模式**：`1. 创作模式` / `2. 开发者模式（推荐）` / `3. 全权限模式`。

之后常用快捷命令：
- `echo-bridge`：按已保存配置直接启动
- `echo-bridge --config`：重新选择隧道或切换权限模式
- `echo-bridge --mode creator` / `--mode dev` / `--mode full`：本次临时切换权限模式
- `echo-bridge --github`：打开纯复制粘贴的 GitHub 免密推送配置向导（支持自动填好权限的 HTTPS Token 或一键生成 SSH 公钥）
- `echo-bridge --update`：一键拉取最新版本（无需手动 `cd` 和 `git pull`）
- `echo-bridge --help`：在 Termux 里直接查看全部快捷命令速查表
- `echo-bridge --reset`：重新选择酒馆根目录与全部配置

> **手机端用网页 AI 推送 GitHub 提示**：首次启动选择开发者/全权限模式时会自动询问是否配置 GitHub；也可以随时输入 `echo-bridge --github`，按提示点开预填好权限的链接复制 Token 粘贴即可完成免密配置。

## 测试
```bash
npm test
```
