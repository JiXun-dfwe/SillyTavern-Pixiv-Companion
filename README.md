# Pixiv-Companion（Pixiv 插图）

专为 **SillyTavern（酒馆）** 打造的 Pixiv 自动配图与边聊边刷图扩展，由**前端扩展（`Pixiv-Companion`）**与**服务端代理插件（`pixiv-proxy`）**两部分协作运行，支持 AI 多标签原位配图、世界书联动触发、悬浮窗独立筛选刷图、大图灯箱缩放拖拽、动图播放及酒馆生态联动。

---

## 功能特性

### 1. 聊天自动配图与多标签引擎
- **三类标签智能解析**：
  - `<pic tags="标签1,标签2,..." />`：常规人物与场景配图。
  - `<pic-bg tags="场景1,场景2,..." />`：纯风景/背景空镜（开启 **「BG 场景图提纯」** 时跳过角色前缀并优先保留无人物背景图）。
  - `<pic-cg tags="R-18,动作/体位,..." />`：重要剧情/亲密/NSFW 特写 CG（开启 **「CG 标签强制 R-18」** 时强制按 R-18 分级检索）。
- **AI 原位多图渲染**：AI 输出标签模式下，完全按照 AI 回复中输出标签的所在段落与数量原位插入，不限制位置与数量；自动隐藏原始标签并展开被包裹的正文。
- **常规插图位置**：针对非标签模式（仅关注 / 仅收藏 / 仅发现页 / 手动 Tag）及关闭原位插入的世界书模式，支持：
  - `楼层末尾（1张）`
  - `正文中段（1张）`
  - `中段及末尾（2张）`（同楼层自动避重）
- **持久化与性能**：匹配到的插画保存在聊天记录（`extra.pixiv_illust` / `extra.pixiv_illusts`）中，刷新或重开对话不丢失；支持「自动渲染楼层数」（超限自动折叠按需加载）与「跳过开场白」。
- **楼层快捷操作**：支持切换「上一张 / 下一张」「上一组 / 下一组」、内联修改搜图 Tag、Pixiv 红心收藏、**喂图**（附加到聊天输入框）、**存图库**（保存到角色图库）与**防社死模糊遮罩**。

### 2. 六种取图模式（互斥切换）
- **AI 输出标签模式**：默认模式，读取 AI 输出的 `<pic>` / `<pic-bg>` / `<pic-cg>` 标签全站搜图。
- **世界书模式**：不依赖 AI 输出标签，逐段扫描已激活世界书条目中的 `[PIXIV:标签]`、`[PIXIV_BG:标签]`、`[PIXIV_CG:标签]` 触发搜图，支持：
  - **按命中段落原位插入**（受专属 **「单楼最多插图数」** 1~5 张限制，关闭后跟随「常规插图位置」）。
  - **发送前清理标记**（避免浪费 Token）与 **连续同词跳过**。
- **仅关注**：仅从已关注的 Pixiv 画师作品中取图（支持「全随机」与「过滤无图作者」）。
- **仅收藏**：忽略 Tag，直接从你的 Pixiv 收藏夹中随机抽取。
- **仅发现页**：忽略 Tag，从 Pixiv 发现页个性化推荐中随机抽取。
- **手动 Tag 模式**：不读取 AI 输出，固定使用填写的手动 Tag 搜图。

### 3. 多维度内容过滤与 Prompt 注入
- **内容分级与排序**：支持 `全年龄`、`全部`（需 Cookie）、`仅 R-18`（需 Cookie），以及 `最新投稿` / `按热门度`（需会员 Cookie）。
- **作品筛选**：支持「精品优先」（`500`～`10000users入り`）、「标签匹配模式」（部分一致 / 完全一致）、「AI 作品过滤」（不过滤 / 屏蔽 AI / 仅看 AI）、「最低点赞数门槛」、「屏蔽漫画」、「屏蔽动图」及「屏蔽 Tag / 画师黑名单」。
- **角色特征 Tag**：按当前角色卡独立保存前置 Tag（如 `白髪,赤目`），搜图时自动拼在关键词最前面。
- **Prompt 自动注入**：可配置注入位置（聊天内指定层 / 主提示词内 / 主提示词前）、深度、角色身份、AI 出图数量（1~5）、标签输出位置与自定义模板（`<pic-cg>` 规则侧重 Pixiv R-18 / NSFW 日文标签）。

### 4. 悬浮窗刷图抽屉 & 独立筛选系统
- **多标签页浏览**：内置「发现」「榜单（日榜/周榜/月榜/新人榜）」「关注（公开/悄悄）」「收藏」「跟随（同步当前对话搜图词）」「搜索（搜作品/搜画师/直达作品 ID 或链接）」。
- **独立过滤面板**：点击悬浮窗顶部 **「筛选」** 按钮可独立设置内容分级、搜索排序、AI 作品过滤、精品门槛、最低赞数与屏蔽漫画/动图，**完全不受插件聊天配图设置的影响**。
- **站内标签快捷搜索**：拉取个人收藏标签后持久化保存并同步到悬浮窗搜索栏，点击即可一键搜图。
- **画师与相似推荐**：支持查看画师全部作品、一键关注/取消关注、查看相似作品推荐，并支持多层返回栈与拖拽位置记忆。

### 5. 大图灯箱、动图支持与调试模拟
- **缩放与平移**：支持滚轮与双击放大（1x～4x）；放大后支持鼠标拖拽与移动端单指平移；未放大时支持键盘方向键与手势切图/翻页。
- **Ugoira 动图播放**：支持服务端解包帧序列并逐帧播放；页面切后台、卡片折叠或离开视口时自动暂停省电。
- **调试模拟**：扩展面板底部支持切换 `<pic>` / `<pic-bg>` / `<pic-cg>` / 无标签模拟 AI 回复，内置 **「测试 AI 多段」** 与带世界书预检反馈的 **「测试世界书」**，无需消耗 Token 即可测试完整配图链路。

---

## 更新日志

### v0.2.0
- **新增多标签与场景/CG 分流**：支持 `<pic-bg>`（BG 场景图提纯）与 `<pic-cg>`（CG 标签强制 R-18），升级 Prompt 模板 `<pic-cg>` 规则以侧重 R-18 / NSFW 标签。
- **新增世界书联动模式**：支持扫描 `[PIXIV:...]` / `[PIXIV_BG:...]` / `[PIXIV_CG:...]`，支持「按命中段落原位插入」、专属「单楼最多插图数」、「发送前清理标记」与「连续同词跳过」。
- **重构插图插入位置**：AI 输出模式完全由 AI 标签位置与数量决定；常规插图位置精简为 `楼层末尾（1张）` / `正文中段（1张）` / `中段及末尾（2张）`；修复 AI 多段触发并发竞态与 HTML5 自闭合标签吞并导致的仅插末尾单图 Bug。
- **悬浮窗独立过滤**：悬浮窗新增独立「筛选」面板（`drawerFilters`），与聊天自动配图过滤条件完全隔离。
- **调试系统升级**：支持标签类型切换、一键「测试 AI 多段」及带世界书预检反馈的「测试世界书」。
- **界面布局优化**：调整「世界书模式」至 AI 模式下方，优化复选框网格间距、选项位置及对齐。

---

## 安装与部署

本扩展由**前端扩展**与**服务端代理插件（独立仓库 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv)）**组成。服务端插件现已拆分至独立 Git 仓库，**安装一次后每次重启酒馆即可自动更新**。

### 1. 安装前端扩展（酒馆界面一键安装）
1. 打开 SillyTavern 顶部 **「扩展」→「安装扩展」**。
2. 填入本仓库地址并安装：
   ```text
   https://github.com/JiXun-dfwe/SillyTavern-Pixiv-Companion
   ```

### 2. 安装服务端插件（支持自动更新）

#### 方式一：懒人一行命令（推荐，自动下载 + 自动改配置）
在 **SillyTavern 根目录**打开终端，复制对应系统的一行命令执行即可：

- **Windows（PowerShell）**：
  ```powershell
  git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy; (Get-Content config.yaml) -replace 'enableServerPlugins:\s*false','enableServerPlugins: true' | Set-Content config.yaml -Encoding UTF8
  ```
- **Linux / macOS / Termux**：
  ```bash
  git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy && sed -i 's/enableServerPlugins: false/enableServerPlugins: true/' config.yaml
  ```

#### 方式二：手动配置（含全自动命令版）
1. **命令版（推荐，在 SillyTavern 根目录执行，自动克隆/更新插件并强制开启 `enableServerPlugins` 与 `enableServerPluginsAutoUpdate`）**：
   - **Windows（PowerShell）**：
     ```powershell
     if (!(Test-Path plugins\pixiv-proxy)) { git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy } else { git -C plugins/pixiv-proxy pull }; if (Test-Path config.yaml) { $c = Get-Content config.yaml -Raw; foreach ($k in 'enableServerPlugins','enableServerPluginsAutoUpdate') { if ($c -match "(?m)^[ \t]*#?[ \t]*$k\s*:") { $c = $c -replace "(?m)^[ \t]*#?[ \t]*$k\s*:.*", "${k}: true" } else { $c = $c.TrimEnd() + "`r`n${k}: true`r`n" } }; Set-Content config.yaml $c -NoNewline -Encoding UTF8 }
     ```
   - **Linux / macOS / Termux（Bash / Zsh）**：
     ```bash
     ( [ -d plugins/pixiv-proxy ] && git -C plugins/pixiv-proxy pull || git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy ) && [ -f config.yaml ] && node -e 'const fs=require("fs");let c=fs.readFileSync("config.yaml","utf8");for(const k of ["enableServerPlugins","enableServerPluginsAutoUpdate"]){const r=new RegExp(`^[ \\t]*#?[ \\t]*${k}\\s*:.*`,"m");c=r.test(c)?c.replace(r,`${k}: true`):c.trimEnd()+`\n${k}: true\n`;}fs.writeFileSync("config.yaml",c);'
     ```
2. **纯手动步骤**：
   - 打开 SillyTavern 根目录下的 `config.yaml`，确保开启服务端插件（`enableServerPluginsAutoUpdate` 默认为 `true`，可保持开启以支持自动更新）：
     ```yaml
     enableServerPlugins: true
     enableServerPluginsAutoUpdate: true
     ```
   - 在 SillyTavern 根目录执行以下命令克隆服务端插件（如不使用 Git，也可下载 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv) 解压至 `plugins/pixiv-proxy/`，但将无法自动更新）：
     ```bash
     git clone https://github.com/JiXun-dfwe/proxy-pixiv.git plugins/pixiv-proxy
     ```

### 3. 重启服务并验证
重启 SillyTavern 服务端后刷新浏览器页面：
1. 在扩展面板中展开 **「Pixiv 插图」**。
2. 点击最下方的 **「检测后端」**，提示「后端代理正常」即表示部署成功。

> 💡 **关于自动更新**：通过 `git clone` 安装的 `plugins/pixiv-proxy` 会在每次启动 SillyTavern 时自动检测并拉取 [`proxy-pixiv`](https://github.com/JiXun-dfwe/proxy-pixiv) 的最新代码；前端扩展可在酒馆「管理扩展」面板中直接点击更新。

---

## 目录结构

```text
SillyTavern-Pixiv-Companion/
├── manifest.json           # 扩展清单
├── index.js                # 主入口与事件绑定
├── style.css               # 样式表
├── README.md               # 说明文档
├── .gitignore              # Git 忽略规则（已排除 .pixiv-auth.json）
├── src/
│   ├── state.js            # 默认配置、运行时状态、悬浮窗独立筛选与基础工具函数
│   ├── api.js              # 后端代理请求封装与作品过滤
│   ├── actions.js          # 喂图、存图库、下载、背景设置与动图播放器
│   ├── card.js             # 聊天楼层配图卡片渲染、多段定位与交互
│   ├── worldbook.js        # 世界书段落级干跑扫描与发送前标记清理
│   ├── lightbox.js         # 大图灯箱（缩放、拖拽平移、手势切换）
│   ├── drawer.js           # 悬浮球、悬浮刷图抽屉与独立筛选面板
│   └── settings.js         # 扩展设置面板 UI 与调试模拟
└── plugins/
    └── pixiv-proxy/
        └── index.mjs       # SillyTavern 服务端代理插件
```
