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
    buildDefaultPromptTemplate,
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
import { scanParagraphsWithWorldbook } from './worldbook.js';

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

export async function simulateAiMessage(rawTags, customText = '', preselectedItem = null, tagType = 'pic') {
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx || !Array.isArray(ctx.chat) || typeof ctx.addOneMessage !== 'function') {
        if (typeof toastr !== 'undefined') toastr.error('当前未进入有效聊天页面，请先打开一个对话');
        return;
    }

    const rawTagStr = String(rawTags || '').trim();
    const cleanTags = rawTagStr || (preselectedItem?.id ? '女の子,笑顔' : '');
    const resolvedTag = ['pic', 'pic-bg', 'pic-cg'].includes(tagType) ? tagType : 'pic';
    const rawBody = String(customText || '').trim().replace(/\\n/g, '\n');
    const hasInlinePicTag = /<(pic(?:-bg|-cg)?)\s+tags\s*=/i.test(rawBody);
    const defaultBodyText = cleanTags
        ? `（调试模式：模拟收到一条带 <${resolvedTag}> 配图标签的 AI 回复）`
        : '（调试模式：模拟无标签 AI 回复）';
    const bodyText = rawBody || defaultBodyText;
    const fullMes = hasInlinePicTag
        ? bodyText
        : (cleanTags ? `${bodyText}\n<${resolvedTag} tags="${cleanTags}" />` : bodyText);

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
                : (s.manualTagMode
                    ? 'manual'
                    : (s.onlyWorldbook ? 'worldbook' : 'ai'))));

    const isSectionOpen = (key) => {
        try {
            return localStorage.getItem(`pixiv_sec_${key}`) !== '0';
        } catch {
            return true;
        }
    };

    const isPosControlledByTag = activeMode === 'ai' || (activeMode === 'worldbook' && s.worldbookInlineInsert);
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

                <details class="pixiv-settings-section" data-section-key="basic" ${isSectionOpen('basic') ? 'open' : ''}>
                    <summary class="pixiv-section-title" title="控制自动配图开关、悬浮窗入口与卡片默认展示方式">基础与显示</summary>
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
                        <label class="checkbox_label" title="开启后第 0 楼（开场白）不会自动触发世界书或无标签随机配图（显式带 &lt;pic&gt; 标签除外）">
                            <input id="pixiv-setting-skip-first" type="checkbox" ${s.skipFirstFloor ? 'checked' : ''} />
                            <span>跳过开场白</span>
                        </label>
                        <label class="checkbox_label" title="开启后楼层图片默认模糊显示，点击图片后解除遮罩">
                            <input id="pixiv-setting-blur" type="checkbox" ${s.blurMask ? 'checked' : ''} />
                            <span>防社死模糊遮罩</span>
                        </label>
                        <label class="checkbox_label" title="关闭后，楼层图片下方仅保留点赞和收起图片按钮，其余按钮折叠进更多栏">
                            <input id="pixiv-setting-default-expand-actions" type="checkbox" ${s.defaultExpandActions ? 'checked' : ''} />
                            <span>默认展开操作</span>
                        </label>
                        <label class="checkbox_label" title="开启后，遇到多页作品（如 2P 以上图集）时随机抽取其中一页展示，避免总是只显示第 1 页">
                            <input id="pixiv-setting-random-multipage" type="checkbox" ${s.randomMultiPage ? 'checked' : ''} />
                            <span>多图随机选页</span>
                        </label>
                    </div>
                    <div class="pixiv-settings-grid2" style="margin-bottom:0;">
                        <div class="pixiv-settings-row" style="margin-bottom:0;">
                            <label for="pixiv-setting-recent-floors" title="仅自动渲染最近几层配图，超出自动折叠不加载，0 为不限">自动渲染楼层数</label>
                            <input id="pixiv-setting-recent-floors" type="number" min="0" max="200" step="1" class="text_pole" value="${s.maxRecentRenderFloors}" title="超出该楼层数后自动折叠且不自动加载，0 为不限" />
                        </div>
                        <div class="pixiv-settings-row" style="margin-bottom:0;">
                            <label for="pixiv-setting-insert-pos" title="仅用于非标签模式（仅关注/仅收藏/仅发现页/手动Tag）或世界书关闭原位插入时；AI 输出模式完全由 Prompt 中的标签位置与数量决定">常规插图位置</label>
                            <select id="pixiv-setting-insert-pos" class="text_pole" ${isPosControlledByTag ? 'disabled' : ''} title="楼层末尾：末尾1张；正文中段：中段1张；中段及末尾：中段+末尾共2张（AI 输出模式下由标签位置与数量决定）">
                                <option value="end" ${s.insertPosition === 'end' ? 'selected' : ''}>楼层末尾（1张）</option>
                                <option value="middle" ${s.insertPosition === 'middle' ? 'selected' : ''}>正文中段（1张）</option>
                                <option value="middle_end" ${s.insertPosition === 'middle_end' ? 'selected' : ''}>中段及末尾（2张）</option>
                            </select>
                        </div>
                    </div>
                    <div class="pixiv-btn-row" style="margin-top:8px;">
                        <button id="pixiv-setting-open-drawer" type="button" class="menu_button" title="打开可拖拽的 Pixiv 悬浮画廊与搜图抽屉">打开悬浮窗</button>
                        <button id="pixiv-setting-reset-fab" type="button" class="menu_button" title="将悬浮按钮恢复到屏幕右下角默认位置并确保显示">重置悬浮按钮</button>
                    </div>
                </details>

                <details class="pixiv-settings-section" data-section-key="source" ${isSectionOpen('source') ? 'open' : ''}>
                    <summary class="pixiv-section-title" title="选择聊天配图的图片来源（六种模式互斥）">取图模式与来源</summary>
                    <div class="pixiv-mode-block ${activeMode === 'ai' ? 'is-active' : ''}" data-mode-block="ai">
                        <label class="pixiv-radio-label" title="默认模式：读取 AI 输出的 &lt;pic&gt; / &lt;pic-bg&gt; / &lt;pic-cg&gt; 标签全站搜图（需开启下方「自动注入配图 Prompt」或在预设中写入规则）">
                            <input name="pixiv-source-mode" type="radio" value="ai" ${activeMode === 'ai' ? 'checked' : ''} />
                            <span>AI 输出标签模式</span>
                        </label>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'worldbook' ? 'is-active' : ''}" data-mode-block="worldbook">
                        <label class="pixiv-radio-label" title="不依赖 AI 输出标签，逐段扫描已激活世界书条目中的 [PIXIV:标签]、[PIXIV_BG:标签] 或 [PIXIV_CG:标签] 触发搜图与段落插图">
                            <input name="pixiv-source-mode" type="radio" value="worldbook" ${activeMode === 'worldbook' ? 'checked' : ''} />
                            <span>世界书模式</span>
                        </label>
                        <div id="pixiv-worldbook-sub" class="pixiv-sub-options ${activeMode === 'worldbook' ? '' : 'is-disabled'}">
                            <label class="checkbox_label" title="开启后按世界书命中段落后原位插入（受下方单楼最多插图数限制）；关闭后跟随上方「常规插图位置」">
                                <input id="pixiv-setting-wb-inline" type="checkbox" ${s.worldbookInlineInsert ? 'checked' : ''} ${activeMode === 'worldbook' ? '' : 'disabled'} />
                                <span>按命中段落原位插入</span>
                            </label>
                            <label class="checkbox_label" title="发送消息给 AI 前自动移除世界书注入文本中的 [PIXIV:...] 标记，避免浪费 Token">
                                <input id="pixiv-setting-wb-strip" type="checkbox" ${s.worldbookStripTags ? 'checked' : ''} ${activeMode === 'worldbook' ? '' : 'disabled'} />
                                <span>发送前清理标记</span>
                            </label>
                            <label class="checkbox_label" title="相邻两楼触发相同的单个世界书标签时，跳过本次自动插图避免刷屏">
                                <input id="pixiv-setting-wb-skip-dup" type="checkbox" ${s.worldbookSkipDuplicate ? 'checked' : ''} ${activeMode === 'worldbook' ? '' : 'disabled'} />
                                <span>连续同词跳过</span>
                            </label>
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-max-per-floor" title="仅限制世界书模式按命中段落原位插入时单条回复最多插图数（1~5）">单楼最多插图数</label>
                                <input id="pixiv-setting-max-per-floor" type="number" min="1" max="5" step="1" class="text_pole" value="${s.maxIllustsPerFloor}" ${(activeMode === 'worldbook' && s.worldbookInlineInsert) ? '' : 'disabled'} title="仅限制世界书模式单条 AI 回复最多插入几张配图（1~5）" />
                            </div>
                        </div>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'followed' ? 'is-active' : ''}" data-mode-block="followed">
                        <label class="pixiv-radio-label" title="仅从你已关注的 Pixiv 画师作品中取图">
                            <input name="pixiv-source-mode" type="radio" value="followed" ${activeMode === 'followed' ? 'checked' : ''} />
                            <span>仅关注</span>
                        </label>
                        <div id="pixiv-only-followed-sub" class="pixiv-sub-options ${activeMode === 'followed' ? '' : 'is-disabled'}">
                            <label class="checkbox_label" title="开启后忽略 Tag，直接从关注画师中全随机抽取作品">
                                <input id="pixiv-setting-only-followed-random" type="checkbox" ${s.onlyFollowedArtistsRandom ? 'checked' : ''} ${activeMode === 'followed' ? '' : 'disabled'} />
                                <span>全随机</span>
                            </label>
                        </div>
                    </div>

                    <div class="pixiv-mode-block ${activeMode === 'bookmarks' ? 'is-active' : ''}" data-mode-block="bookmarks">
                        <label class="pixiv-radio-label" title="忽略 Tag，仅从你的 Pixiv 收藏夹中随机抽取插画">
                            <input name="pixiv-source-mode" type="radio" value="bookmarks" ${activeMode === 'bookmarks' ? 'checked' : ''} />
                            <span>仅收藏</span>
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
                </details>

                <details class="pixiv-settings-section" data-section-key="filter" ${isSectionOpen('filter') ? 'open' : ''}>
                    <summary class="pixiv-section-title" title="按分级、AI 生成、类型、点赞数与黑名单过滤作品">内容分级与过滤</summary>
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
                        <label class="checkbox_label" title="全局过滤无插画作品的作者">
                            <input id="pixiv-setting-hide-no-illust" type="checkbox" ${s.hideNoIllustArtists ? 'checked' : ''} />
                            <span>过滤无图作者</span>
                        </label>
                        <label class="checkbox_label" title="开启后，AI 输出 &lt;pic-cg&gt; 与世界书 [PIXIV_CG:...] 剧情 CG 标签强制按 R-18 分级搜索；关闭时跟随全局内容分级">
                            <input id="pixiv-setting-cg-r18" type="checkbox" ${s.cgForceR18 ? 'checked' : ''} />
                            <span>CG 标签强制 R-18</span>
                        </label>
                        <label class="checkbox_label" title="开启后，AI 输出 &lt;pic-bg&gt; 与世界书 [PIXIV_BG:...] 场景标签优先保留纯风景/背景作品；关闭时仅跳过角色前缀">
                            <input id="pixiv-setting-scene-purify" type="checkbox" ${s.scenePurify ? 'checked' : ''} />
                            <span>BG 场景图提纯</span>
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
                            <label for="pixiv-setting-search-mode" title="部分一致召回多但噪音多；完全一致仅匹配完整标签，适合精确搜场景或角色">标签匹配模式</label>
                            <select id="pixiv-setting-search-mode" class="text_pole" title="部分一致召回多但噪音多；完全一致仅匹配完整标签，适合精确搜场景或角色">
                                <option value="s_tag" ${s.searchMode === 's_tag' ? 'selected' : ''}>部分一致</option>
                                <option value="s_tag_full" ${s.searchMode === 's_tag_full' ? 'selected' : ''}>完全一致</option>
                            </select>
                        </div>
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-ai-filter" title="按 Pixiv 作品的 AI 生成标记进行过滤">AI 作品过滤</label>
                            <select id="pixiv-setting-ai-filter" class="text_pole" title="按 Pixiv 作品的 AI 生成标记进行过滤">
                                <option value="all" ${s.aiFilter === 'all' ? 'selected' : ''}>不过滤</option>
                                <option value="hide_ai" ${s.aiFilter === 'hide_ai' ? 'selected' : ''}>屏蔽 AI 生成作品</option>
                                <option value="only_ai" ${s.aiFilter === 'only_ai' ? 'selected' : ''}>仅看 AI 生成作品</option>
                            </select>
                        </div>
                    </div>

                    <div class="pixiv-settings-grid2">
                        <div class="pixiv-settings-row">
                            <label for="pixiv-setting-min-likes" title="大于此点赞数的作品才显示，0 为不限">最低点赞数门槛</label>
                            <input id="pixiv-setting-min-likes" type="number" min="0" max="1000000" step="100" class="text_pole" value="${s.minLikes}" placeholder="0 为不限" title="大于此点赞数的作品才显示，0 为不限" />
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
                        <label for="pixiv-setting-blocked-tags" title="包含这些 Tag 的作品将被自动过滤，多个请用逗号分隔">屏蔽 Tag</label>
                        <input id="pixiv-setting-blocked-tags" type="text" class="text_pole" value="${escapeHtml(s.blockedTags)}" placeholder="逗号分隔，如：漫画,4コマ,R-18G" title="包含这些 Tag 的作品将被自动过滤，多个请用逗号分隔" />
                    </div>

                    <div class="pixiv-settings-row" style="margin-bottom:0;">
                        <details class="pixiv-cookie-guide">
                            <summary id="pixiv-blocked-users-summary" title="展开查看或移除已屏蔽的画师">已屏蔽画师 (${(s.blockedUsers || []).length})</summary>
                            <div id="pixiv-blocked-users-list" class="pixiv-blocked-chips" style="margin-top:6px;"></div>
                        </details>
                    </div>
                </details>

                <details class="pixiv-settings-section" data-section-key="prompt" ${isSectionOpen('prompt') ? 'open' : ''}>
                    <summary class="pixiv-section-title" title="配置当前角色的前置搜图 Tag，以及让 AI 输出配图标签的提示词注入">角色特征与 Prompt 注入</summary>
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
                            <span>自动注入配图 Prompt</span>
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
                        <div class="pixiv-settings-grid2" style="margin-bottom:6px;">
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-prompt-count" title="引导 AI 每次回复输出的 &lt;pic&gt; 标签数量上限（1~5）">AI 出图数量</label>
                                <input id="pixiv-setting-prompt-count" type="number" min="1" max="5" step="1" class="text_pole" value="${s.promptTagCount}" title="引导 AI 每次回复输出的 &lt;pic&gt; 标签数量上限（1~5）" />
                            </div>
                            <div class="pixiv-settings-row" style="margin-bottom:0;">
                                <label for="pixiv-setting-prompt-placement" title="引导 AI 将 &lt;pic&gt; 标签输出在回复末尾或正文段落中间（配合上方「AI 输出标签位置」可实现原位插图）">标签输出位置</label>
                                <select id="pixiv-setting-prompt-placement" class="text_pole" title="引导 AI 将 &lt;pic&gt; 标签输出在回复末尾或正文段落中间">
                                    <option value="end" ${s.promptTagPlacement === 'end' ? 'selected' : ''}>仅回复末尾</option>
                                    <option value="inline" ${s.promptTagPlacement === 'inline' ? 'selected' : ''}>正文段落中间</option>
                                    <option value="mixed" ${s.promptTagPlacement === 'mixed' ? 'selected' : ''}>正文中段或末尾</option>
                                </select>
                            </div>
                        </div>
                        <label for="pixiv-setting-prompt" title="引导 AI 输出 &lt;pic tags=&quot;...&quot; /&gt; 的规则文本（修改上方数量或位置会自动更新模板，也可手动微调）">Prompt 模板</label>
                        <textarea id="pixiv-setting-prompt" class="text_pole pixiv-prompt-preview" title="引导 AI 输出 &lt;pic tags=&quot;...&quot; /&gt; 的规则文本">${escapeHtml(s.promptTemplate)}</textarea>
                        <div class="pixiv-btn-row">
                            <button id="pixiv-setting-copy-prompt" type="button" class="menu_button">复制模板</button>
                            <button id="pixiv-setting-reset-prompt" type="button" class="menu_button">恢复默认</button>
                        </div>
                    </div>
                </details>

                <details class="pixiv-settings-section" data-section-key="account" ${isSectionOpen('account') ? 'open' : ''} style="margin-bottom:0;">
                    <summary class="pixiv-section-title" title="配置独立代理地址、Pixiv 登录 Cookie、检查账号状态与模拟调试">账号 Cookie 与调试</summary>
                    <div class="pixiv-settings-row">
                        <label for="pixiv-setting-proxy-url" title="留空默认使用 SillyTavern 内置服务端插件；TauriTavern 等不支持 Node 后端插件的客户端可运行独立代理并填入地址">独立代理地址（可选）</label>
                        <input id="pixiv-setting-proxy-url" type="text" class="text_pole" value="${escapeHtml(s.proxyBaseUrl)}" placeholder="留空使用酒馆内置插件，TauriTavern 可填 http://127.0.0.1:8787" title="填写独立运行的 proxy-pixiv 服务地址；留空走酒馆内置插件" />
                    </div>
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
                        <label title="不消耗 AI Token，模拟插入 AI 回复以测试 AI 输出标签（&lt;pic&gt;/&lt;pic-bg&gt;/&lt;pic-cg&gt;）、世界书联动与段落插图效果"><b>调试模拟</b></label>
                        <div class="pixiv-settings-inline" style="margin-bottom:6px;">
                            <select id="pixiv-debug-tag-type" class="text_pole" style="flex:0 0 132px;" title="选择模拟 AI 输出的标签类型（选择「无标签」可用于测试世界书或无标签随机模式）">
                                <option value="pic">&lt;pic&gt; 常规配图</option>
                                <option value="pic-bg">&lt;pic-bg&gt; BG 场景</option>
                                <option value="pic-cg">&lt;pic-cg&gt; 剧情 CG</option>
                                <option value="none">无标签（测世界书）</option>
                            </select>
                            <input id="pixiv-debug-tags" type="text" class="text_pole" value="女の子,笑顔,カフェ" placeholder="测试标签（逗号分隔）" title="填写标签内容；若下方正文已手写 &lt;pic...&gt; 标签则优先使用正文" style="margin:0;" />
                        </div>
                        <textarea id="pixiv-debug-text" rows="2" class="text_pole" placeholder="可选正文（支持换行分段，也可直接手写多段 &lt;pic&gt;/&lt;pic-bg&gt;/&lt;pic-cg&gt; 或世界书触发词）" title="支持多行正文，用于测试正文中段插图、AI 多段标签或世界书逐段命中" style="margin-bottom:6px;resize:vertical;">（调试模拟回复）</textarea>
                        <div class="pixiv-btn-row">
                            <button id="pixiv-debug-simulate" type="button" class="menu_button" title="按上方标签类型与正文插入一条模拟 AI 回复">模拟 AI 消息</button>
                            <button id="pixiv-debug-simulate-multi" type="button" class="menu_button" title="插入一段包含 &lt;pic-bg&gt;、&lt;pic&gt;、&lt;pic-cg&gt; 的多段剧情，测试 AI 输出多图、BG 提纯与 CG R-18">测试 AI 多段</button>
                            <button id="pixiv-debug-simulate-wb" type="button" class="menu_button" title="按正文对当前激活世界书进行预检并插入无标签消息，测试 [PIXIV:...] / [PIXIV_BG:...] / [PIXIV_CG:...] 逐段触发">测试世界书</button>
                            <button id="pixiv-debug-health" type="button" class="menu_button" title="检查 Pixiv 后端代理是否在线">检测后端</button>
                        </div>
                    </div>
                </details>
            </div>
        </div>
    `;

    container.insertAdjacentHTML('beforeend', html);
    container.querySelectorAll('details.pixiv-settings-section[data-section-key]').forEach((det) => {
        det.addEventListener('toggle', () => {
            try {
                localStorage.setItem(`pixiv_sec_${det.dataset.sectionKey}`, det.open ? '1' : '0');
            } catch {}
        });
    });
    renderBlockedUsersUI();

    document.getElementById('pixiv-setting-enabled')?.addEventListener('change', (e) => {
        getSettings().enabled = e.target.checked;
        saveSettingsDebounced();
        syncExtensionPrompt();
    });

    document.getElementById('pixiv-setting-random-multipage')?.addEventListener('change', (e) => {
        getSettings().randomMultiPage = e.target.checked;
        saveSettingsDebounced();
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

    document.getElementById('pixiv-setting-max-per-floor')?.addEventListener('change', (e) => {
        const val = Math.max(1, Math.min(5, Math.floor(Number(e.target.value) || 1)));
        e.target.value = String(val);
        getSettings().maxIllustsPerFloor = val;
        saveSettingsDebounced();
    });

    const syncInsertPosControlState = () => {
        const cur = getSettings();
        const isAi = !cur.onlyBookmarks && !cur.onlyDiscovery && !cur.onlyFollowedArtists && !cur.manualTagMode && !cur.onlyWorldbook;
        const posSelect = document.getElementById('pixiv-setting-insert-pos');
        if (posSelect) {
            posSelect.disabled = isAi || (cur.onlyWorldbook && cur.worldbookInlineInsert);
        }
        const maxPerFloorInput = document.getElementById('pixiv-setting-max-per-floor');
        if (maxPerFloorInput) {
            maxPerFloorInput.disabled = !(cur.onlyWorldbook && cur.worldbookInlineInsert);
        }
    };

    document.getElementById('pixiv-setting-insert-pos')?.addEventListener('change', (e) => {
        getSettings().insertPosition = e.target.value;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-wb-inline')?.addEventListener('change', (e) => {
        getSettings().worldbookInlineInsert = e.target.checked;
        syncInsertPosControlState();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-scene-purify')?.addEventListener('change', (e) => {
        getSettings().scenePurify = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-search-mode')?.addEventListener('change', (e) => {
        getSettings().searchMode = e.target.value;
        poolCache.clear();
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-skip-first')?.addEventListener('change', (e) => {
        getSettings().skipFirstFloor = e.target.checked;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-wb-strip')?.addEventListener('change', (e) => {
        getSettings().worldbookStripTags = e.target.checked;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-wb-skip-dup')?.addEventListener('change', (e) => {
        getSettings().worldbookSkipDuplicate = e.target.checked;
        saveSettingsDebounced();
    });

    document.getElementById('pixiv-setting-cg-r18')?.addEventListener('change', (e) => {
        getSettings().cgForceR18 = e.target.checked;
        poolCache.clear();
        saveSettingsDebounced();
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
        cur.onlyWorldbook = mode === 'worldbook';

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

        const wbSub = document.getElementById('pixiv-worldbook-sub');
        const wbInlineInput = document.getElementById('pixiv-setting-wb-inline');
        const wbStripInput = document.getElementById('pixiv-setting-wb-strip');
        const wbSkipInput = document.getElementById('pixiv-setting-wb-skip-dup');
        wbSub?.classList.toggle('is-disabled', mode !== 'worldbook');
        if (wbInlineInput) wbInlineInput.disabled = mode !== 'worldbook';
        if (wbStripInput) wbStripInput.disabled = mode !== 'worldbook';
        if (wbSkipInput) wbSkipInput.disabled = mode !== 'worldbook';
        syncInsertPosControlState();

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
        if (galleryState.tab === 'following' || (galleryState.tab === 'search' && galleryState.searchType === 'user')) {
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
        const synced = await syncCookieToServer(true);
        if (synced || !getSettings().phpsessid) {
            await refreshAccountStatus(true);
        }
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

    const regeneratePromptTemplate = (notifyPlacementHint = false) => {
        const s = getSettings();
        const nextTpl = buildDefaultPromptTemplate(s.promptTagCount, s.promptTagPlacement);
        s.promptTemplate = nextTpl;
        const promptEl = document.getElementById('pixiv-setting-prompt');
        if (promptEl) promptEl.value = nextTpl;
        saveSettingsDebounced();
        syncExtensionPrompt();
    };

    document.getElementById('pixiv-setting-prompt-count')?.addEventListener('input', (e) => {
        const val = Math.max(1, Math.min(5, Math.floor(Number(e.target.value) || 1)));
        getSettings().promptTagCount = val;
        regeneratePromptTemplate(false);
    });

    document.getElementById('pixiv-setting-prompt-placement')?.addEventListener('change', (e) => {
        getSettings().promptTagPlacement = e.target.value;
        regeneratePromptTemplate(true);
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
        const s = getSettings();
        const nextTpl = buildDefaultPromptTemplate(s.promptTagCount, s.promptTagPlacement);
        s.promptTemplate = nextTpl;
        const ta = document.getElementById('pixiv-setting-prompt');
        if (ta) ta.value = nextTpl;
        saveSettingsDebounced();
        syncExtensionPrompt();
        if (typeof toastr !== 'undefined') toastr.success('已按当前规则重新生成 Prompt 模板');
    });

    document.getElementById('pixiv-setting-open-drawer')?.addEventListener('click', () => {
        openGalleryDrawer();
    });

    document.getElementById('pixiv-setting-reset-fab')?.addEventListener('click', () => {
        const s = getSettings();
        s.showFab = true;
        s.fabX = null;
        s.fabY = null;
        s.mobileFabX = null;
        s.mobileFabY = null;
        const fabCheckbox = document.getElementById('pixiv-setting-fab');
        if (fabCheckbox) fabCheckbox.checked = true;
        saveSettingsDebounced();
        applyFabVisibility();
        if (typeof toastr !== 'undefined') toastr.success('已重置悬浮按钮到默认右下角位置');
    });

    const debugTagSamples = {
        pic: '女の子,笑顔,カフェ',
        'pic-bg': '夜景,街並み,雨',
        'pic-cg': '女の子,寝室,逆光',
    };
    const debugSampleValues = new Set(Object.values(debugTagSamples));
    const debugTagTypeEl = document.getElementById('pixiv-debug-tag-type');
    const debugTagsInputEl = document.getElementById('pixiv-debug-tags');

    debugTagTypeEl?.addEventListener('change', () => {
        const type = debugTagTypeEl.value;
        if (!debugTagsInputEl) return;
        const isNone = type === 'none';
        debugTagsInputEl.disabled = isNone;
        if (!isNone) {
            const cur = debugTagsInputEl.value.trim();
            if (!cur || debugSampleValues.has(cur)) {
                debugTagsInputEl.value = debugTagSamples[type] || debugTagSamples.pic;
            }
        }
    });

    document.getElementById('pixiv-debug-simulate')?.addEventListener('click', async () => {
        const tagType = debugTagTypeEl?.value || 'pic';
        const tags = tagType === 'none' ? '' : (debugTagsInputEl?.value || '');
        const text = document.getElementById('pixiv-debug-text')?.value || '';
        await simulateAiMessage(tags, text, null, tagType === 'none' ? 'pic' : tagType);
    });

    document.getElementById('pixiv-debug-simulate-multi')?.addEventListener('click', async () => {
        const multiSampleText = [
            '夜幕降临，细雨斜斜洒落在霓虹闪烁的街道上，空气中弥漫着湿润的凉意。\n<pic-bg tags="夜景,街並み,雨" />',
            '推开转角咖啡馆的木门，暖黄的灯光扑面而来。她收起雨伞，抬起头露出了温柔的微笑。\n<pic tags="女の子,笑顔,カフェ" />',
            '夜深回到房间后，窗外月色如水，她轻声靠近，在昏暗光影中望向你的双眼。\n<pic-cg tags="女の子,寝室,逆光" />',
        ].join('\n\n');
        await simulateAiMessage('', multiSampleText);
    });

    document.getElementById('pixiv-debug-simulate-wb')?.addEventListener('click', async () => {
        const cur = getSettings();
        const customRaw = String(document.getElementById('pixiv-debug-text')?.value || '').trim().replace(/\\n/g, '\n');
        const hasCustomStory = customRaw && customRaw !== '（调试模拟回复）' && !/<pic(?:-bg|-cg)?\s+tags\s*=/i.test(customRaw);
        const sampleText = hasCustomStory
            ? customRaw
            : [
                '窗外不知何时下起了瓢泼大雨，雨水顺着街灯昏黄的光晕斜斜落下，整座城市仿佛被夜色与雨幕笼罩。',
                '推开咖啡馆的木门，暖黄的灯光和烘焙咖啡的香气扑面而来。她收起雨伞，抬起头露出了温柔的微笑。',
                '两人找了个靠窗的角落坐下，听着雨滴敲打玻璃的声音，静静聊起了接下来的打算。',
            ].join('\n\n');

        const fakeBlocks = sampleText.split(/\n{2,}|\n/).map((t) => ({ textContent: t.trim() })).filter((b) => b.textContent);
        const hits = await scanParagraphsWithWorldbook(fakeBlocks, cur.maxIllustsPerFloor);
        if (typeof toastr !== 'undefined') {
            if (!cur.onlyWorldbook) {
                toastr.warning('当前未开启「世界书模式」，请在上方「取图模式与来源」切换后再测世界书联动');
            } else if (hits.length) {
                const summary = hits.map((h) => `[${h.type}:${h.rawTags}]`).join('、');
                toastr.info(`世界书预检命中 ${hits.length} 处：${summary}`);
            } else {
                toastr.info('当前激活世界书未命中 [PIXIV/PIXIV_BG/PIXIV_CG] 标记，请确认世界书条目关键词与正文匹配');
            }
        }
        await simulateAiMessage('', sampleText);
    });

    document.getElementById('pixiv-setting-proxy-url')?.addEventListener('change', async (e) => {
        const raw = String(e.target.value || '').trim().replace(/\/+$/, '');
        if (raw && !/^https?:\/\//i.test(raw)) {
            if (typeof toastr !== 'undefined') toastr.warning('独立代理地址请以 http:// 或 https:// 开头');
            e.target.value = getSettings().proxyBaseUrl;
            return;
        }
        e.target.value = raw;
        getSettings().proxyBaseUrl = raw;
        poolCache.clear();
        saveSettingsDebounced();
        if (typeof toastr !== 'undefined') {
            toastr.success(raw ? `已切换独立代理地址：${raw}` : '已恢复使用酒馆内置服务端插件');
        }
        if (getSettings().phpsessid) {
            const synced = await syncCookieToServer(true);
            if (synced) {
                await refreshAccountStatus(false);
            }
        } else {
            await refreshAccountStatus(false);
        }
    });

    document.getElementById('pixiv-debug-health')?.addEventListener('click', async () => {
        await checkBackendHealth();
    });
}
