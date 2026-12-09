import {
    eventSource,
    event_types,
    extension_prompt_roles,
    extension_prompt_types,
    saveSettingsDebounced,
} from '../../../../../script.js';
import { importTagToCurrentCharacter } from './actions.js';
import {
    checkBackendHealth,
    checkUsersHasIllusts,
    fetchIllustDetail,
    refreshAccountStatus,
    syncCookieToServer,
} from './api.js';
import { restoreAllMessagesInChat } from './card.js';
import {
    applyFabVisibility,
    loadGalleryPage,
    openGalleryDrawer,
    refreshBookmarkTags,
    renderFollowingArtistOptions,
    syncBlockedButtonsInDom,
} from './drawer.js';
import {
    DEFAULT_PROMPT_TEMPLATE,
    escapeHtml,
    galleryState,
    getCharacterPrefixTags,
    getCurrentCharKey,
    getSettings,
    normalizeSearchWord,
    poolCache,
    runtimeFlags,
    syncExtensionPrompt,
    tabSnapshots,
} from './state.js';

export function renderBlockedUsersUI() {
    const container = document.getElementById('pixiv-blocked-users-list');
    const summaryEl = document.getElementById('pixiv-blocked-users-summary');
    const list = getSettings().blockedUsers || [];
    if (summaryEl) {
        summaryEl.textContent = `已屏蔽画师 (${list.length})`;
    }
    if (!container) return;
    if (!list.length) {
        container.innerHTML = '<span style="font-size:12px;opacity:0.65;">暂无屏蔽画师</span>';
        return;
    }

    container.innerHTML = list.map((u) => {
        const id = typeof u === 'object' && u ? String(u.id) : String(u);
        const name = typeof u === 'object' && u && u.name ? String(u.name) : id;
        const label = name !== id ? `${name} (${id})` : id;
        return `<span class="pixiv-chip">${escapeHtml(label)}<button type="button" data-unblock-id="${escapeHtml(id)}" title="取消屏蔽">×</button></span>`;
    }).join('');

    container.querySelectorAll('[data-unblock-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const targetId = btn.dataset.unblockId;
            const s = getSettings();
            s.blockedUsers = s.blockedUsers.filter((u) => {
                const uid = typeof u === 'object' && u ? String(u.id) : String(u);
                return uid !== targetId;
            });
            saveSettingsDebounced();
            poolCache.clear();
            renderBlockedUsersUI();
            syncBlockedButtonsInDom(targetId, false);
            if (typeof toastr !== 'undefined') toastr.success(`已取消屏蔽画师 ${targetId}`);
        });
    });
}

export async function simulateAiMessage(rawTags, customText = '', preselectedItem = null) {
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx || !Array.isArray(ctx.chat) || typeof ctx.addOneMessage !== 'function') {
        if (typeof toastr !== 'undefined') toastr.error('当前未进入有效聊天页面，请先打开一个对话');
        return;
    }

    const cleanTags = String(rawTags || '').trim() || '女の子,笑顔';
    const bodyText = String(customText || '').trim() || '（调试模式：模拟收到一条带配图标签的 AI 回复）';
    const fullMes = `${bodyText}\n<pic tags="${cleanTags}" />`;

    const isGroup = Boolean(ctx.groupId);
    const charObj = !isGroup ? ctx.characters?.[ctx.characterId] : null;
    const message = {
        name: charObj?.name || 'Pixiv Debug',
        is_user: false,
        is_system: false,
        send_date: Date.now(),
        mes: fullMes,
        extra: {
            is_pixiv_debug: true,
        },
        ...(charObj?.avatar ? { force_avatar: `/characters/${encodeURIComponent(charObj.avatar)}` } : {}),
    };

    if (preselectedItem?.id) {
        const detail = await fetchIllustDetail(preselectedItem.id, preselectedItem.thumb || '');
        message.extra.pixiv_illust = {
            word: normalizeSearchWord(cleanTags),
            id: detail.id,
            title: detail.title,
            userName: detail.userName,
            userId: detail.userId,
            pageCount: detail.pageCount || 1,
            urls: detail.urls,
        };
    }

    ctx.chat.push(message);
    const messageId = ctx.chat.length - 1;

    await eventSource.emit(event_types.MESSAGE_RECEIVED, messageId, 'extension');
    ctx.addOneMessage(message);
    await eventSource.emit(event_types.CHARACTER_MESSAGE_RENDERED, messageId, 'extension');
    ctx.saveChatConditional?.();
}

export function buildSettingsUI() {
    const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!container || document.getElementById('pixiv-companion-settings')) return;

    const s = getSettings();
    const activeMode = s.onlyBookmarks
        ? 'bookmarks'
        : (s.onlyDiscovery
            ? 'discovery'
            : (s.onlyFollowedArtists
                ? 'followed'
                : (s.manualTagMode ? 'manual' : 'ai')));

    const html = `
        <div id="pixiv-companion-settings" class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Pixiv 插图</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <div id="pixiv-account-status" class="pixiv-account-box">
                    <span>未拉取 Pixiv 账号状态</span>
                </div>

                <div class="pixiv-settings-section">
                    <div class="pixiv-section-title" title="控制自动配图开关、悬浮窗入口与卡片默认展示方式">基础与显示</div>
                    <div class="pixiv-settings-checks">
                        <label class="checkbox_label" title="开启后自动识别 AI 回复中的配图标签并在楼层渲染插画">
                            <input id="pixiv-setting-enabled" type="checkbox" ${s.enabled ? 'checked' : ''} />
                            <span>启用自动配图</span>
                        </label>
                        <label class="checkbox_label" title="关闭后，收到消息时默认收起为小胶囊，点击可展开">
                            <input id="pixiv-setting-default-expand" type="checkbox" ${s.defaultExpandCard ? 'checked' : ''} />
                            <span>默认展开配图</span>
                        </label> 
                        <label class="checkbox_label" title="在页面显示可拖拽的 Pixiv 悬浮球入口（关闭后仍可从扩展菜单打开）">
                            <input id="pixiv-setting-fab" type="checkbox" ${s.showFab ? 'checked' : ''} />
                            <span>显示悬浮按钮</span>
                        </label>
                        <label class="checkbox_label" title="关闭后，楼层图片下方仅保留点赞和收起图片按钮，其余按钮折叠进更多栏">
                            <input id="pixiv-setting-default-expand-actions" type="checkbox" ${s.defaultExpandActions ? 'checked' : ''} />
                            <span>默认展开操作按钮</span>
                        </label>
                        <label class="checkbox_label" title="开启后楼层图片默认模糊显示，点击图片后解除遮罩">
                            <input id="pixiv-setting-blur" type="checkbox" ${s.blurMask ? 'checked' : ''} />
                            <span>防社死模糊遮罩</span>
                        </label>
                    </div>
                    <div class="pixiv-settings-row" style="margin-bottom:0;">
                        <label for="pixiv-setting-recent-floors" title="仅自动渲染最近几层配图，超出自动折叠不加载，0 为不限">自动渲染楼层数</label>
                        <input id="pixiv-setting-recent-floors" type="number" min="0" max="200" step="1" class="text_pole" value="${s.maxRecentRenderFloors}" title="超出该楼层数后自动折叠且不自动加载，0 为不限" />
                    </div>
                </div>

                <div class="pixiv-settings-section">
                    <div class="pixiv-section-title" title="选择聊天配图的图片来源（五种模式互斥）">取图模式与来源</div>
                    <div class="pixiv-mode-block ${activeMode === 'ai' ? 'is-active' : ''}" data-mode-block="ai">
                        <label class="pixiv-radio-label" title="默认模式：读取 AI 回复末尾的 &lt;pic tags=&quot;...&quot; /&gt; 全站搜图（需开启下方「自动注入配图 Prompt」或在预设中写入规则）">
                            <input name="pixiv-source-mode" type="radio" value="ai" ${activeMode === 'ai' ? 'checked' : ''} />
                            <span>全站搜图</span>
                        </label>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'followed' ? 'is-active' : ''}" data-mode-block="followed">
                        <label class="pixiv-radio-label" title="仅从你已关注的 Pixiv 画师作品中取图">
                            <input name="pixiv-source-mode" type="radio" value="followed" ${activeMode === 'followed' ? 'checked' : ''} />
                            <span>仅关注画师</span>
                        </label>
                        <div id="pixiv-only-followed-sub" class="pixiv-sub-options ${activeMode === 'followed' ? '' : 'is-disabled'}">
                            <label class="checkbox_label" title="开启后忽略 Tag，直接从关注画师中全随机抽取作品">
                                <input id="pixiv-setting-only-followed-random" type="checkbox" ${s.onlyFollowedArtistsRandom ? 'checked' : ''} ${activeMode === 'followed' ? '' : 'disabled'} />
                                <span>全随机</span>
                            </label>
                            <label class="checkbox_label" title="自动跳过无插画作品的关注画师">
                                <input id="pixiv-setting-hide-no-illust" type="checkbox" ${s.hideNoIllustArtists ? 'checked' : ''} />
                                <span>过滤无图作者</span>
                            </label>
                        </div>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'bookmarks' ? 'is-active' : ''}" data-mode-block="bookmarks">
                        <label class="pixiv-radio-label" title="忽略 Tag，仅从你的 Pixiv 收藏夹中随机抽取插画">
                            <input name="pixiv-source-mode" type="radio" value="bookmarks" ${activeMode === 'bookmarks' ? 'checked' : ''} />
                            <span>仅从收藏中获取</span>
                        </label>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'discovery' ? 'is-active' : ''}" data-mode-block="discovery">
                        <label class="pixiv-radio-label" title="忽略 Tag，仅从 Pixiv 发现页推荐中随机抽取插画">
                            <input name="pixiv-source-mode" type="radio" value="discovery" ${activeMode === 'discovery' ? 'checked' : ''} />
                            <span>仅发现页</span>
                        </label>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'manual' ? 'is-active' : ''}" data-mode-block="manual">
                        <label class="pixiv-radio-label" title="不读取 AI 输出，固定使用下方填写的手动 Tag 搜图">
                            <input name="pixiv-source-mode" type="radio" value="manual" ${activeMode === 'manual' ? 'checked' : ''} />
                            <span>手动 Tag 模式</span>
                        </label>
                        <div id="pixiv-manual-tag-sub" class="pixiv-sub-options ${activeMode === 'manual' ? '' : 'is-disabled'}">
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-manual-tags" title="多个 Tag 请用逗号或空格分隔">手动搜图 Tag</label>
                                <input id="pixiv-setting-manual-tags" type="text" class="text_pole" value="${escapeHtml(s.manualTags)}" placeholder="例如：女の子,白髪,笑顔" title="多个 Tag 请用逗号或空格分隔" ${activeMode === 'manual' ? '' : 'disabled'} />
                            </div>
                        </div>
                    </div>
                </div>

                <div class="pixiv-settings-section">
                    <div class="pixiv-section-title" title="按分级、AI 生成、类型、点赞数与黑名单过滤作品">内容分级与过滤</div>
                    <div class="pixiv-settings-checks">
                        <label class="checkbox_label" title="搜图时优先拼接 users入り 精品门槛标签以提升画质">
                            <input id="pixiv-setting-quality" type="checkbox" ${s.qualityBoost ? 'checked' : ''} />
                            <span>精品优先</span>
                        </label>
                        <label class="checkbox_label" title="自动过滤 Pixiv 漫画类型（illustType = 1）的作品">
                            <input id="pixiv-setting-hide-manga" type="checkbox" ${s.hideManga ? 'checked' : ''} />
                            <span>屏蔽漫画</span>
                        </label>
                        <label class="checkbox_label" title="自动过滤 Pixiv 动图类型（Ugoira）的作品">
                            <input id="pixiv-setting-hide-ugoira" type="checkbox" ${s.hideUgoira ? 'checked' : ''} />
                            <span>屏蔽动图</span>
                        </label>
                    </div>

                    <div class="pixiv-settings-grid2">
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-mode" title="「全部」和「仅 R-18」需先在下方配置有效 Cookie">内容分级</label>
                            <select id="pixiv-setting-mode" class="text_pole" title="「全部」和「仅 R-18」需先在下方配置有效 Cookie">
                                <option value="safe" ${s.mode === 'safe' ? 'selected' : ''}>全年龄</option>
                                <option value="all" ${s.mode === 'all' ? 'selected' : ''}>全部</option>
                                <option value="r18" ${s.mode === 'r18' ? 'selected' : ''}>仅 R-18</option>
                            </select>
                        </div>
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-order" title="「按热门度」需要 Pixiv 会员账号 Cookie 才有效">搜索排序</label>
                            <select id="pixiv-setting-order" class="text_pole" title="「按热门度」需要 Pixiv 会员账号 Cookie 才有效">
                                <option value="date_d" ${s.order === 'date_d' ? 'selected' : ''}>最新投稿</option>
                                <option value="popular_d" ${s.order === 'popular_d' ? 'selected' : ''}>按热门度</option>
                            </select>
                        </div>
                    </div>

                    <div class="pixiv-settings-grid2">
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-ai-filter" title="按 Pixiv 作品的 AI 生成标记进行过滤">AI 作品过滤</label>
                            <select id="pixiv-setting-ai-filter" class="text_pole" title="按 Pixiv 作品的 AI 生成标记进行过滤">
                                <option value="all" ${s.aiFilter === 'all' ? 'selected' : ''}>不过滤</option>
                                <option value="hide_ai" ${s.aiFilter === 'hide_ai' ? 'selected' : ''}>屏蔽 AI 生成作品</option>
                                <option value="only_ai" ${s.aiFilter === 'only_ai' ? 'selected' : ''}>仅看 AI 生成作品</option>
                            </select>
                        </div>
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-quality-threshold" title="开启「精品优先」时附加的收藏数门槛标签">精品门槛</label>
                            <select id="pixiv-setting-quality-threshold" class="text_pole" title="开启「精品优先」时附加的收藏数门槛标签">
                                <option value="500users入り" ${s.qualityThreshold === '500users入り' ? 'selected' : ''}>500users入り</option>
                                <option value="1000users入り" ${s.qualityThreshold === '1000users入り' ? 'selected' : ''}>1000users入り</option>
                                <option value="5000users入り" ${s.qualityThreshold === '5000users入り' ? 'selected' : ''}>5000users入り</option>
                                <option value="10000users入り" ${s.qualityThreshold === '10000users入り' ? 'selected' : ''}>10000users入り</option>
                            </select>
                        </div>
                    </div>

                    <div class="pixiv-settings-row">
                        <label for="pixiv-setting-min-likes" title="大于此点赞数的作品才显示，0 为不限">最低点赞数门槛</label>
                        <input id="pixiv-setting-min-likes" type="number" min="0" max="1000000" step="100" class="text_pole" value="${s.minLikes}" placeholder="0 为不限" title="大于此点赞数的作品才显示，0 为不限" />
                    </div>

                    <div class="pixiv-settings-row">
                        <label for="pixiv-setting-blocked-tags" title="包含这些 Tag 的作品将被自动过滤，多个请用逗号分隔">屏蔽 Tag</label>
                        <input id="pixiv-setting-blocked-tags" type="text" class="text_pole" value="${escapeHtml(s.blockedTags)}" placeholder="逗号分隔，如：漫画,4コマ,R-18G" title="包含这些 Tag 的作品将被自动过滤，多个请用逗号分隔" />
                    </div>

                    <div class="pixiv-settings-row" style="margin-bottom:0;">
                        <details class="pixiv-cookie-guide">
                            <summary id="pixiv-blocked-users-summary" title="展开查看或移除已屏蔽的画师">已屏蔽画师 (${(s.blockedUsers || []).length})</summary>
                            <div id="pixiv-blocked-users-list" class="pixiv-blocked-chips" style="margin-top:6px;"></div>
                        </details>
                    </div>
                </div>

                <div class="pixiv-settings-section">
                    <div class="pixiv-section-title" title="配置当前角色的前置搜图 Tag，以及让 AI 输出配图标签的提示词注入">角色特征与 Prompt 注入</div>
                    <div class="pixiv-settings-row">
                        <label for="pixiv-setting-char-tags" title="按当前角色保存，搜图时自动拼在搜图词最前面">角色特征 Tag</label>
                        <input id="pixiv-setting-char-tags" type="text" class="text_pole" value="${escapeHtml(getCharacterPrefixTags())}" placeholder="例如：初音ミク 或 白髪,赤目" title="按当前角色保存，搜图时自动拼在搜图词最前面" />
                        <div class="pixiv-settings-inline">
                            <select id="pixiv-setting-btag-select" class="text_pole">
                                <option value="">从站内收藏标签导入...</option>
                            </select>
                            <button id="pixiv-setting-btag-load" type="button" class="menu_button" style="width:auto;margin:0;" title="拉取后将同步到悬浮窗搜索栏快捷标签并持久化保存">拉取标签</button>
                        </div>
                    </div>

                    <div class="pixiv-settings-row" style="margin-bottom:0;">
                        <label class="checkbox_label" style="margin-bottom:4px;" title="开启后会在每次请求 AI 时自动注入下方 Prompt 模板，引导 AI 输出配图标签">
                            <input id="pixiv-setting-auto-inject" type="checkbox" ${s.autoInjectPrompt ? 'checked' : ''} />
                            <span>自动注入配图Prompt</span>
                        </label>
                        <div class="pixiv-settings-grid3">
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-prompt-pos" title="决定配图指令插入到上下文提示词中的位置">注入位置</label>
                                <select id="pixiv-setting-prompt-pos" class="text_pole" title="决定配图指令插入到上下文提示词中的位置">
                                    <option value="${extension_prompt_types.IN_CHAT}" ${s.promptPosition === extension_prompt_types.IN_CHAT ? 'selected' : ''}>聊天内指定层</option>
                                    <option value="${extension_prompt_types.IN_PROMPT}" ${s.promptPosition === extension_prompt_types.IN_PROMPT ? 'selected' : ''}>主提示词内</option>
                                    <option value="${extension_prompt_types.BEFORE_PROMPT}" ${s.promptPosition === extension_prompt_types.BEFORE_PROMPT ? 'selected' : ''}>主提示词前</option>
                                </select>
                            </div>
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-prompt-depth" title="0 表示最新消息末尾，1 表示倒数第 1 条前，以此类推">深度</label>
                                <input id="pixiv-setting-prompt-depth" type="number" min="0" max="100" step="1" class="text_pole" value="${s.promptDepth}" ${s.promptPosition === extension_prompt_types.IN_CHAT ? '' : 'disabled'} title="0 表示最新消息末尾，1 表示倒数第 1 条前，以此类推" />
                            </div>
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-prompt-role" title="注入该指令时使用的消息角色身份">注入角色</label>
                                <select id="pixiv-setting-prompt-role" class="text_pole" title="注入该指令时使用的消息角色身份">
                                    <option value="${extension_prompt_roles.SYSTEM}" ${s.promptRole === extension_prompt_roles.SYSTEM ? 'selected' : ''}>System</option>
                                    <option value="${extension_prompt_roles.USER}" ${s.promptRole === extension_prompt_roles.USER ? 'selected' : ''}>User</option>
                                    <option value="${extension_prompt_roles.ASSISTANT}" ${s.promptRole === extension_prompt_roles.ASSISTANT ? 'selected' : ''}>Assistant</option>
                                </select>
                            </div>
                        </div>
                        <label for="pixiv-setting-prompt" title="引导 AI 在回复末尾输出 &lt;pic tags=&quot;...&quot; /&gt; 的规则文本">Prompt模板</label>
                        <textarea id="pixiv-setting-prompt" class="text_pole pixiv-prompt-preview" title="引导 AI 在回复末尾输出 &lt;pic tags=&quot;...&quot; /&gt; 的规则文本">${escapeHtml(s.promptTemplate)}</textarea>
                        <div class="pixiv-btn-row">
                            <button id="pixiv-setting-copy-prompt" type="button" class="menu_button">复制模板</button>
                            <button id="pixiv-setting-reset-prompt" type="button" class="menu_button">恢复默认</button>
                            <button id="pixiv-setting-open-drawer" type="button" class="menu_button">打开悬浮窗</button>
                        </div>
                    </div>
                </div>

                <div class="pixiv-settings-section" style="margin-bottom:0;">
                    <div class="pixiv-section-title" title="配置 Pixiv 登录 Cookie、检查账号状态与模拟调试">账号 Cookie 与调试</div>
                    <div class="pixiv-settings-row">
                        <label for="pixiv-setting-cookie" title="用于解锁 R-18、收藏夹、关注画师和真实点赞/收藏功能，保存在服务端">Pixiv PHPSESSID</label>
                        <input id="pixiv-setting-cookie" type="password" class="text_pole" value="${escapeHtml(s.phpsessid)}" placeholder="粘贴 PHPSESSID（服务端永久保存）" title="填写 Pixiv 登录 Cookie 中的 PHPSESSID 值" />
                        <div class="pixiv-btn-row">
                            <button id="pixiv-setting-save" type="button" class="menu_button" title="将 Cookie 同步并永久保存到服务端">保存 Cookie</button>
                            <button id="pixiv-setting-pull-account" type="button" class="menu_button" title="验证当前 Cookie 并刷新登录账号昵称与会员状态">拉取账号状态</button>
                            <a class="menu_button" href="https://www.pixiv.net/" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center;" title="在新标签页打开 Pixiv 官网">打开 Pixiv</a>
                        </div>
                        <details class="pixiv-cookie-guide">
                            <summary title="展开查看各端获取 PHPSESSID 的方法">Cookie 获取教程</summary>
                            <div class="pixiv-cookie-guide-body">
                                <p><b>电脑</b>：登录 pixiv.net 按 F12 → 应用(Application) → Cookie → 复制 <code>PHPSESSID</code>。</p>
                                <p><b>安卓</b>：Firefox 装 Cookie-Editor 扩展 → 登录 Pixiv 复制 <code>PHPSESSID</code>。</p>
                                <p><b>iOS</b>：Alook 浏览器工具箱 → Cookie 管理复制，或直接用电脑填一次（全端共用）。</p>
                            </div>
                        </details>
                    </div>

                    <div class="pixiv-settings-row" style="margin-bottom:0;">
                        <label title="不消耗 AI Token，直接向当前对话插入一条带配图标签的模拟消息以测试配图效果"><b>调试模拟</b></label>
                        <div class="pixiv-settings-grid2">
                            <input id="pixiv-debug-tags" type="text" class="text_pole" value="女の子,笑顔,カフェ" placeholder="测试标签" />
                            <input id="pixiv-debug-text" type="text" class="text_pole" value="（调试模拟回复）" placeholder="可选正文" />
                        </div>
                        <div class="pixiv-btn-row">
                            <button id="pixiv-debug-simulate" type="button" class="menu_button">模拟 AI 消息</button>
                            <button id="pixiv-debug-health" type="button" class="menu_button">检测后端</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;

    container.insertAdjacentHTML('beforeend', html);
    renderBlockedUsersUI();

    document.getElementById('pixiv-setting-enabled')?.addEventListener('change', (e) => {
        getSettings().enabled = e.target.checked;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-fab')?.addEventListener('change', (e) => {
        getSettings().showFab = e.target.checked;
        saveSettingsDebounced();
        applyFabVisibility();
    });

    document.getElementById('pixiv-setting-quality')?.addEventListener('change', (e) => {
        getSettings().qualityBoost = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-blur')?.addEventListener('change', (e) => {
        getSettings().blurMask = e.target.checked;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-default-expand')?.addEventListener('change', (e) => {
        getSettings().defaultExpandCard = e.target.checked;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-default-expand-actions')?.addEventListener('change', (e) => {
        const expanded = e.target.checked;
        getSettings().defaultExpandActions = expanded;
        saveSettingsDebounced();
        document.querySelectorAll('.pixiv-auto-card').forEach((card) => {
            if (card.dataset.actionsExpanded === '1' || card.dataset.actionsExpanded === '0') return;
            card.querySelector('.pixiv-card-more-bar')?.classList.toggle('is-hidden', !expanded);
            card.querySelector('[data-action="toggle-actions"]')?.classList.toggle('is-active', expanded);
        });
    });

    document.getElementById('pixiv-setting-recent-floors')?.addEventListener('change', (e) => {
        const val = Math.max(0, Math.min(200, Math.floor(Number(e.target.value) || 0)));
        e.target.value = String(val);
        getSettings().maxRecentRenderFloors = val;
        saveSettingsDebounced();
        restoreAllMessagesInChat();
    });

    document.getElementById('pixiv-setting-hide-manga')?.addEventListener('change', (e) => {
        getSettings().hideManga = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-hide-ugoira')?.addEventListener('change', (e) => {
        getSettings().hideUgoira = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
    });

    const applySourceMode = (mode) => {
        const cur = getSettings();
        cur.onlyFollowedArtists = mode === 'followed';
        cur.onlyBookmarks = mode === 'bookmarks';
        cur.onlyDiscovery = mode === 'discovery';
        cur.manualTagMode = mode === 'manual';

        document.querySelectorAll('.pixiv-mode-block[data-mode-block]').forEach((el) => {
            el.classList.toggle('is-active', el.getAttribute('data-mode-block') === mode);
        });

        const followedSub = document.getElementById('pixiv-only-followed-sub');
        const followedRandomInput = document.getElementById('pixiv-setting-only-followed-random');
        followedSub?.classList.toggle('is-disabled', mode !== 'followed');
        if (followedRandomInput) followedRandomInput.disabled = mode !== 'followed';

        const manualSub = document.getElementById('pixiv-manual-tag-sub');
        const manualTagsInput = document.getElementById('pixiv-setting-manual-tags');
        manualSub?.classList.toggle('is-disabled', mode !== 'manual');
        if (manualTagsInput) manualTagsInput.disabled = mode !== 'manual';

        runtimeFlags.cachedFollowedUserIds = null;
        poolCache.clear();
        Object.keys(tabSnapshots).forEach((k) => {
            tabSnapshots[k].items = [];
        });
        saveSettingsDebounced();
    };

    document.querySelectorAll('input[name="pixiv-source-mode"]').forEach((radio) => {
        radio.addEventListener('change', (e) => {
            if (e.target.checked) {
                applySourceMode(e.target.value);
            }
        });
    });

    document.getElementById('pixiv-setting-only-followed-random')?.addEventListener('change', (e) => {
        getSettings().onlyFollowedArtistsRandom = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-manual-tags')?.addEventListener('input', (e) => {
        getSettings().manualTags = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-hide-no-illust')?.addEventListener('change', async (e) => {
        getSettings().hideNoIllustArtists = e.target.checked;
        runtimeFlags.cachedFollowedUserIds = null;
        poolCache.clear();
        saveSettingsDebounced();
        if (e.target.checked && galleryState.followingUsers.length > 0) {
            await checkUsersHasIllusts(galleryState.followingUsers);
        }
        renderFollowingArtistOptions();
        if (galleryState.tab === 'following') {
            loadGalleryPage(true);
        }
    });

    document.getElementById('pixiv-setting-ai-filter')?.addEventListener('change', (e) => {
        getSettings().aiFilter = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-quality-threshold')?.addEventListener('change', (e) => {
        getSettings().qualityThreshold = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-min-likes')?.addEventListener('change', (e) => {
        const val = Math.max(0, Math.min(1000000, Math.floor(Number(e.target.value) || 0)));
        e.target.value = String(val);
        getSettings().minLikes = val;
        poolCache.clear();
        Object.keys(tabSnapshots).forEach((k) => {
            tabSnapshots[k].items = [];
        });
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-mode')?.addEventListener('change', (e) => {
        getSettings().mode = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-order')?.addEventListener('change', (e) => {
        getSettings().order = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-char-tags')?.addEventListener('input', (e) => {
        const key = getCurrentCharKey();
        if (!key) return;
        getSettings().characterTags[key] = e.target.value.trim();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-btag-load')?.addEventListener('click', async () => {
        await refreshBookmarkTags(true, true);
    });

    document.getElementById('pixiv-setting-btag-select')?.addEventListener('change', (e) => {
        const tag = e.target.value;
        if (!tag) return;
        importTagToCurrentCharacter(tag);
        e.target.value = '';
    });

    document.getElementById('pixiv-setting-blocked-tags')?.addEventListener('input', (e) => {
        getSettings().blockedTags = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-save')?.addEventListener('click', async () => {
        getSettings().phpsessid = document.getElementById('pixiv-setting-cookie')?.value.trim() || '';
        poolCache.clear();
        saveSettingsDebounced();
        await syncCookieToServer();
        await refreshAccountStatus(true);
    });

    document.getElementById('pixiv-setting-pull-account')?.addEventListener('click', async () => {
        await refreshAccountStatus(true);
    });

    document.getElementById('pixiv-setting-auto-inject')?.addEventListener('change', (e) => {
        getSettings().autoInjectPrompt = e.target.checked;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-prompt-pos')?.addEventListener('change', (e) => {
        const pos = Number(e.target.value);
        getSettings().promptPosition = pos;
        const depthInput = document.getElementById('pixiv-setting-prompt-depth');
        if (depthInput) depthInput.disabled = pos !== extension_prompt_types.IN_CHAT;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-prompt-depth')?.addEventListener('input', (e) => {
        const val = Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0)));
        getSettings().promptDepth = val;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-prompt-role')?.addEventListener('change', (e) => {
        getSettings().promptRole = Number(e.target.value);
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-prompt')?.addEventListener('input', (e) => {
        getSettings().promptTemplate = e.target.value;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-copy-prompt')?.addEventListener('click', async () => {
        const text = getSettings().promptTemplate || DEFAULT_PROMPT_TEMPLATE;
        try {
            await navigator.clipboard.writeText(text);
            if (typeof toastr !== 'undefined') toastr.success('提示词模板已复制');
        } catch {
            if (typeof toastr !== 'undefined') toastr.info('请手动全选文本框内容复制');
        }
    });

    document.getElementById('pixiv-setting-reset-prompt')?.addEventListener('click', () => {
        getSettings().promptTemplate = DEFAULT_PROMPT_TEMPLATE;
        const ta = document.getElementById('pixiv-setting-prompt');
        if (ta) ta.value = DEFAULT_PROMPT_TEMPLATE;
        saveSettingsDebounced();
        syncExtensionPrompt();
        if (typeof toastr !== 'undefined') toastr.success('已恢复默认 Prompt 模板');
    });

    document.getElementById('pixiv-setting-open-drawer')?.addEventListener('click', () => {
        openGalleryDrawer();
    });

    document.getElementById('pixiv-debug-simulate')?.addEventListener('click', async () => {
        const tags = document.getElementById('pixiv-debug-tags')?.value || '';
        const text = document.getElementById('pixiv-debug-text')?.value || '';
        await simulateAiMessage(tags, text);
    });

    document.getElementById('pixiv-debug-health')?.addEventListener('click', async () => {
        await checkBackendHealth();
    });
}
