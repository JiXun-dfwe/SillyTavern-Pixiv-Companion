# Pixiv-Companion

SillyTavern 的 Pixiv 自动配图与悬浮刷图扩展，由前端扩展与服务端代理插件两部分组成。

## 核心功能

- **多种取图模式**：支持 AI 输出标签、世界书、仅关注、仅收藏、仅发现页与手动 Tag 六种互斥模式。
- **三类标签分流**：`<pic>` 常规配图、`<pic-bg>` 纯场景空镜提纯、`<pic-cg>` R-18 / NSFW 特写 CG。
- **原位多图与插入位置**：AI 输出标签模式按回复中标签所在位置与数量原位插图；其余模式支持楼层末尾、正文中段或中段及末尾。
- **世界书联动**：扫描激活条目中的 `[PIXIV:标签]`、`[PIXIV_BG:标签]`、`[PIXIV_CG:标签]`，支持原位插入、单楼插图上限与发送前清理标记。
- **内容过滤与 Prompt 注入**：支持分级、排序、精品门槛、AI 作品过滤、标签匹配模式、角色特征前置 Tag、黑名单及自动 Prompt 注入。
- **悬浮窗独立刷图**：内置发现、榜单、关注、收藏、跟随与搜索页，顶部「筛选」面板独立于聊天配图设置。
- **交互与辅助功能**：支持切图换组、行内改 Tag、红心收藏、喂图、存图库、模糊遮罩、大图灯箱缩放拖拽、Ugoira 动图播放及底部调试模拟。

## 使用说明

### 1. 安装前端扩展
打开 SillyTavern 顶部 **「扩展」→「安装扩展」**，填入以下地址并安装：
```text
https://github.com/JiXun-dfwe/SillyTavern-Pixiv-Companion
```

### 2. 安装服务端插件
服务端插件托管于独立仓库 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv)，通过 Git 安装后每次重启酒馆会自动拉取更新。

#### 方式一：一键命令安装
在 **SillyTavern 根目录**打开终端执行对应命令，自动克隆或更新插件并修改 `config.yaml`：

- Windows PowerShell：
  ```powershell
  if (!(Test-Path plugins\pixiv-proxy)) { git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy } else { git -C plugins/pixiv-proxy pull }; if (Test-Path config.yaml) { $c = Get-Content config.yaml -Raw; foreach ($k in 'enableServerPlugins','enableServerPluginsAutoUpdate') { if ($c -match "(?m)^[ \t]*#?[ \t]*$k\s*:") { $c = $c -replace "(?m)^[ \t]*#?[ \t]*$k\s*:.*", "${k}: true" } else { $c = $c.TrimEnd() + "`r`n${k}: true`r`n" } }; Set-Content config.yaml $c -NoNewline -Encoding UTF8 }
  ```
- Linux / macOS / Termux：
  ```bash
  ( [ -d plugins/pixiv-proxy ] && git -C plugins/pixiv-proxy pull || git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy ) && [ -f config.yaml ] && node -e 'const fs=require("fs");let c=fs.readFileSync("config.yaml","utf8");for(const k of ["enableServerPlugins","enableServerPluginsAutoUpdate"]){const r=new RegExp(`^[ \\t]*#?[ \\t]*${k}\\s*:.*`,"m");c=r.test(c)?c.replace(r,`${k}: true`):c.trimEnd()+`\n${k}: true\n`;}fs.writeFileSync("config.yaml",c);'
  ```

#### 方式二：手动配置
1. 在 SillyTavern 根目录的 `config.yaml` 中开启服务端插件与自动更新：
   ```yaml
   enableServerPlugins: true
   enableServerPluginsAutoUpdate: true
   ```
2. 在 SillyTavern 根目录克隆服务端插件：
   ```bash
   git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy
   ```

#### 方式三：独立服务端模式（适用于 TauriTavern 等）
TauriTavern 等不支持 Node 服务端插件的客户端，可在本地单独启动 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv)：
```bash
git clone https://github.com/JiXun-dfwe/proxy-pixiv.git
cd proxy-pixiv
node index.mjs
```
启动后在扩展面板 **「账号 Cookie 与调试」→「独立代理地址」** 中填入 `http://127.0.0.1:8787` 即可。

### 3. 启动与基础配置
1. 重启 SillyTavern 并刷新页面，在扩展面板展开 **「Pixiv 插图」**，点击 **「检测后端」** 确认代理正常。
2. 如需浏览 R-18、收藏、关注或按热门度排序，请在扩展面板填入 Pixiv Cookie 后保存。
3. 在扩展面板选择取图模式、内容分级与过滤条件即可开始使用，也可通过底部调试按钮直接测试配图效果。

## 更新说明

### v0.2.0
- 新增 `<pic-bg>` 场景图提纯与 `<pic-cg>` 强制 R-18 分流，并更新 Prompt 中 `<pic-cg>` 的 R-18 / NSFW 标签规则。
- 新增世界书模式，支持扫描 `[PIXIV:...]`、`[PIXIV_BG:...]`、`[PIXIV_CG:...]`，支持原位插入、单楼插图上限、发送前清理标记与连续同词跳过。
- 重构插入位置逻辑：AI 输出模式按标签位置与数量原位插入，其余模式支持楼层末尾、正文中段、中段及末尾，并修复 AI 多段触发仅在末尾插单图的问题。
- 悬浮窗新增独立「筛选」面板，过滤条件与聊天配图设置完全隔离。
- 升级调试模拟，支持切换标签类型、「测试 AI 多段」与带世界书预检的「测试世界书」。
- 优化面板布局与选项对齐，并将服务端插件拆分为独立仓库 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv) 以支持自动更新。

