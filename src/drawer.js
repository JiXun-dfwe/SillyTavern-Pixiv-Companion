import { saveSettingsDebounced } from '../../../../../script.js';
import { showTagActionPopover, startUgoiraPlayer } from './actions.js';
import {
    checkUsersHasIllusts,
    fetchBookmarkTagsFromServer,
    fetchIllustDetail,
    fetchIllustPages,
    filterItemsWithMinLikes,
    toggleFollowArtist,
    togglePixivBookmark,
} from './api.js';
import { attachIllustToLastAiMessage } from './card.js';
import { openLightbox } from './lightbox.js';
import {
    getApiBase,
    drawerBackStack,
    drawerDetailState,
    escapeHtml,
    extractIllustIdFromInput,
    galleryState,
    getDrawerFilters,
    getSettings,
    isArtistBlocked,
    lightboxState,
    normalizeSearchWord,
    poolCache,
    proxyImg,
    runtimeFlags,
    tabSnapshots,
} from './state.js';

let renderBlockedUsersHandler = null;

export function registerDrawerHandlers({ renderBlockedUsersUI } = {}) {
    if (typeof renderBlockedUsersUI === 'function') {
        renderBlockedUsersHandler = renderBlockedUsersUI;
    }
}

export function renderSavedTagsUI() {
    if (!galleryState.bookmarkTags.length) {
        const persisted = getSettings().savedBookmarkTags;
        if (Array.isArray(persisted) && persisted.length > 0) {
            galleryState.bookmarkTags = [...persisted];
        }
    }

    // 1. 同步填充设置面板下拉框
    const settingsSelect = document.getElementById('pixiv-setting-btag-select');
    if (settingsSelect) {
        const opts = galleryState.bookmarkTags
            .map((t) => `<option value="${escapeHtml(t.tag)}">${escapeHtml(t.tag)} (${t.count})</option>`)
            .join('');
        settingsSelect.innerHTML = `<option value="">从站内收藏标签导入...</option>${opts}`;
    }

    // 2. 同步填充悬浮窗站内标签快捷搜索条
    const bar = document.getElementById('pixiv-drawer-saved-tags');
    if (!bar) return;

    const tags = galleryState.bookmarkTags || [];
    const headerAction = `<button id="pixiv-drawer-pull-tags" type="button" class="pixiv-btag-chip pixiv-btag-action" title="从 Pixiv 拉取/刷新站内收藏标签">${tags.length ? '刷新标签' : '拉取标签'}</button>`;

    if (!tags.length) {
        bar.innerHTML = `${headerAction}<span class="pixiv-saved-tags-empty">拉取后可在此点击标签快捷搜图</span>`;
    } else {
        const activeKw = String(galleryState.searchKeyword || galleryState.keyword || '').trim();
        const chips = tags.map((t) => {
            const active = galleryState.tab === 'search' && activeKw === t.tag ? 'is-active' : '';
            return `<button type="button" class="pixiv-btag-chip ${active}" data-saved-tag="${escapeHtml(t.tag)}" title="点击搜索：${escapeHtml(t.tag)}">${escapeHtml(t.tag)} <span class="pixiv-btag-count">(${t.count})</span></button>`;
        }).join('');
        bar.innerHTML = headerAction + chips;
    }

    bar.querySelector('#pixiv-drawer-pull-tags')?.addEventListener('click', () => {
        refreshBookmarkTags(true, true);
    });

    bar.querySelectorAll('[data-saved-tag]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const tag = btn.dataset.savedTag;
            if (tag) searchTagInDrawer(tag);
        });
    });
}

export async function refreshBookmarkTags(forceReload = false, showFeedback = false) {
    const bar = document.getElementById('pixiv-drawer-saved-tags');
    if (bar && (forceReload || !galleryState.bookmarkTags.length)) {
        bar.innerHTML = '<span class="pixiv-saved-tags-empty">正在拉取站内收藏标签...</span>';
    }
    try {
        const { tags, source } = await fetchBookmarkTagsFromServer(forceReload);
        renderSavedTagsUI();
        if (showFeedback && typeof toastr !== 'undefined') {
            if (tags.length) {
                const tip = source === 'works' ? '（从最近收藏作品自动提取）' : '';
                toastr.success(`已拉取 ${tags.length} 个标签，已同步到悬浮窗搜图栏${tip}`);
            } else {
                toastr.info('未获取到收藏标签（你的 Pixiv 收藏夹可能为空）');
            }
        }
    } catch (err) {
        const msg = err?.message || '请先保存 Cookie';
        renderSavedTagsUI();
        if (showFeedback && typeof toastr !== 'undefined') {
            toastr.error(`拉取失败：${msg}`);
        }
    }
}

export function buildGalleryDrawer() {
    if (document.getElementById('pixiv-gallery-fab')) return;

    const df = getDrawerFilters();
    const dfQualityVal = df.qualityBoost ? df.qualityThreshold : 'off';
    const fabHtml = `<button id="pixiv-gallery-fab" type="button" class="pixiv-fab" title="打开 Pixiv"><svg class="pixiv-fab-icon" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="#ffffff" d="M12.2 4.2c4.4 0 7.3 2.5 7.3 6.2 0 3.9-3.1 6.4-7.4 6.4-1.3 0-2.5-.3-3.5-.8v4.3c0 .4.2.6.6.7l.7.1v.9H5.2v-.9l.7-.1c.4-.1.6-.3.6-.7V7.1c0-.4-.2-.6-.6-.7l-.7-.1V5.4c1.4-.4 4.1-1.2 7-1.2zm-.2 1.8c-1.3 0-2.4.2-3.4.5v7.9c.8.5 1.9.8 3.1.8 2.9 0 4.8-1.9 4.8-4.7 0-2.8-1.7-4.5-4.5-4.5z"/></svg></button>`;
    const drawerHtml = `
        <div id="pixiv-gallery-drawer" class="pixiv-drawer is-hidden">
            <div class="pixiv-drawer-top">
                <span>Pixiv</span>
                <div class="pixiv-auto-actions">
                    <button id="pixiv-drawer-filter-toggle" type="button" class="pixiv-auto-btn" title="悬浮窗独立过滤设置（不影响插件自动配图配置）">筛选</button>
                    <button id="pixiv-drawer-refresh" type="button" class="pixiv-auto-btn">刷新</button>
                    <button id="pixiv-drawer-close" type="button" class="pixiv-auto-btn">关闭</button>
                </div>
            </div>
            <div id="pixiv-drawer-filter-panel" class="pixiv-drawer-filter-panel is-hidden">
                <div class="pixiv-df-grid">
                    <div class="pixiv-df-field">
                        <label for="pixiv-df-mode">内容分级</label>
                        <select id="pixiv-df-mode" class="text_pole">
                            <option value="safe" ${df.mode === 'safe' ? 'selected' : ''}>全年龄</option>
                            <option value="all" ${df.mode === 'all' ? 'selected' : ''}>全部</option>
                            <option value="r18" ${df.mode === 'r18' ? 'selected' : ''}>仅 R-18</option>
                        </select>
                    </div>
                    <div class="pixiv-df-field">
                        <label for="pixiv-df-order">搜索排序</label>
                        <select id="pixiv-df-order" class="text_pole">
                            <option value="date_d" ${df.order === 'date_d' ? 'selected' : ''}>最新投稿</option>
                            <option value="popular_d" ${df.order === 'popular_d' ? 'selected' : ''}>按热门度</option>
                        </select>
                    </div>
                    <div class="pixiv-df-field">
                        <label for="pixiv-df-ai">AI 作品</label>
                        <select id="pixiv-df-ai" class="text_pole">
                            <option value="all" ${df.aiFilter === 'all' ? 'selected' : ''}>不过滤</option>
                            <option value="hide_ai" ${df.aiFilter === 'hide_ai' ? 'selected' : ''}>屏蔽 AI</option>
                            <option value="only_ai" ${df.aiFilter === 'only_ai' ? 'selected' : ''}>仅看 AI</option>
                        </select>
                    </div>
                    <div class="pixiv-df-field">
                        <label for="pixiv-df-quality">精品门槛</label>
                        <select id="pixiv-df-quality" class="text_pole">
                            <option value="off" ${dfQualityVal === 'off' ? 'selected' : ''}>不限</option>
                            <option value="500users入り" ${dfQualityVal === '500users入り' ? 'selected' : ''}>500users入り</option>
                            <option value="1000users入り" ${dfQualityVal === '1000users入り' ? 'selected' : ''}>1000users入り</option>
                            <option value="5000users入り" ${dfQualityVal === '5000users入り' ? 'selected' : ''}>5000users入り</option>
                            <option value="10000users入り" ${dfQualityVal === '10000users入り' ? 'selected' : ''}>10000users入り</option>
                        </select>
                    </div>
                </div>
                <div class="pixiv-df-bottom">
                    <div class="pixiv-df-likes">
                        <label for="pixiv-df-min-likes">赞数≥</label>
                        <input id="pixiv-df-min-likes" type="number" min="0" max="1000000" step="100" class="text_pole" value="${df.minLikes}" title="最低点赞数门槛，0 为不限" />
                    </div>
                    <label class="checkbox_label" title="屏蔽漫画类型作品">
                        <input id="pixiv-df-hide-manga" type="checkbox" ${df.hideManga ? 'checked' : ''} />
                        <span>屏蔽漫画</span>
                    </label>
                    <label class="checkbox_label" title="屏蔽动图类型作品">
                        <input id="pixiv-df-hide-ugoira" type="checkbox" ${df.hideUgoira ? 'checked' : ''} />
                        <span>屏蔽动图</span>
                    </label>
                    <button id="pixiv-df-reset" type="button" class="pixiv-auto-btn" title="恢复悬浮窗默认过滤条件">重置</button>
                </div>
            </div>
            <div class="pixiv-drawer-tabs">
                <button type="button" class="pixiv-tab-btn" data-tab="discovery">发现</button>
                <button type="button" class="pixiv-tab-btn is-active" data-tab="ranking">榜单</button>
                <button type="button" class="pixiv-tab-btn" data-tab="following">关注</button>
                <button type="button" class="pixiv-tab-btn" data-tab="bookmarks">收藏</button>
                <button type="button" class="pixiv-tab-btn" data-tab="chat">跟随</button>
                <button type="button" class="pixiv-tab-btn" data-tab="search">搜索</button>
            </div>
            <div id="pixiv-drawer-search-bar" class="pixiv-drawer-search">
                <select id="pixiv-drawer-search-type" class="text_pole is-hidden" style="flex:0 0 74px;">
                    <option value="illust">作品</option>
                    <option value="user">画师</option>
                </select>
                <input id="pixiv-drawer-word" type="text" class="text_pole" placeholder="输入 Tag、作品 ID 或 Pixiv 链接" />
                <button id="pixiv-drawer-go" type="button" class="menu_button" style="width:auto;margin:0;">搜索</button>
            </div>
            <div id="pixiv-drawer-saved-tags" class="pixiv-drawer-saved-tags is-hidden"></div>
            <div id="pixiv-drawer-filter-bar" class="pixiv-drawer-filters">
                <button id="pixiv-drawer-subview-back" type="button" class="pixiv-auto-btn is-hidden"><i class="fa-solid fa-arrow-left" style="margin-right:4px;"></i>返回</button>
                <select id="pixiv-drawer-rank-mode" class="text_pole" title="榜单类型">
                    <option value="daily">日榜</option>
                    <option value="weekly">周榜</option>
                    <option value="monthly">月榜</option>
                    <option value="rookie">新人榜</option>
                </select>
                <span id="pixiv-drawer-context-label" class="is-hidden" style="flex:1;font-size:11px;opacity:0.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></span>
                <button id="pixiv-drawer-follow-artist" type="button" class="pixiv-auto-btn is-hidden">关注</button>
                <button id="pixiv-drawer-block-artist" type="button" class="pixiv-auto-btn is-hidden" title="屏蔽该画师">屏蔽</button>
            </div>
            <div id="pixiv-drawer-artist-bar" class="pixiv-drawer-search is-hidden">
                <select id="pixiv-drawer-following-rest" class="text_pole" style="flex:0 0 84px;">
                    <option value="show">公开关注</option>
                    <option value="hide">悄悄关注</option>
                </select>
                <select id="pixiv-drawer-artist" class="text_pole" style="flex:1 1 0;min-width:0;">
                    <option value="">请先加载关注画师...</option>
                </select>
                <button id="pixiv-drawer-following-unfollow" type="button" class="pixiv-auto-btn" style="flex:0 0 auto;white-space:nowrap;" title="取消关注当前选中的画师">取消关注</button>
                <button id="pixiv-drawer-following-block" type="button" class="pixiv-auto-btn" style="flex:0 0 auto;white-space:nowrap;" title="屏蔽当前选中的画师">屏蔽</button>
            </div>
            <div id="pixiv-drawer-grid" class="pixiv-drawer-grid"></div>
            <div id="pixiv-drawer-detail" class="pixiv-drawer-detail is-hidden"></div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', fabHtml + drawerHtml);
    applyFabVisibility();
    syncDrawerTabButtons();
    renderSavedTagsUI();

    const extMenu = document.getElementById('extensionsMenu');
    if (extMenu && !document.getElementById('pixiv-menu-item')) {
        const item = document.createElement('div');
        item.id = 'pixiv-menu-item';
        item.className = 'list-group-item flex-container flexGap5';
        item.innerHTML = '<i class="fa-solid fa-images"></i><span>Pixiv 刷图</span>';
        item.addEventListener('click', () => {
            openGalleryDrawer();
        });
        extMenu.appendChild(item);
    }

    const fab = document.getElementById('pixiv-gallery-fab');
    const drawer = document.getElementById('pixiv-gallery-drawer');

    setupDrawerDrag(drawer);
    setupFabDrag(fab);

    fab?.addEventListener('click', () => {
        if (drawer?.classList.contains('is-hidden')) {
            openGalleryDrawer();
        } else {
            drawer?.classList.add('is-hidden');
        }
    });

    document.getElementById('pixiv-drawer-close')?.addEventListener('click', () => {
        drawer?.classList.add('is-hidden');
    });

    const dfPanel = document.getElementById('pixiv-drawer-filter-panel');
    const dfToggleBtn = document.getElementById('pixiv-drawer-filter-toggle');
    const syncDrawerFilterBadge = () => {
        const curDf = getDrawerFilters();
        const isCustom = curDf.mode !== 'safe'
            || curDf.order !== 'date_d'
            || curDf.aiFilter !== 'all'
            || curDf.hideManga
            || curDf.hideUgoira
            || !curDf.qualityBoost
            || curDf.qualityThreshold !== '1000users入り'
            || Number(curDf.minLikes || 0) > 0;
        dfToggleBtn?.classList.toggle('is-active', isCustom || !dfPanel?.classList.contains('is-hidden'));
    };
    const applyDrawerFilterChange = () => {
        saveSettingsDebounced();
        Object.keys(tabSnapshots).forEach((k) => {
            tabSnapshots[k].items = [];
        });
        syncDrawerFilterBadge();
        closeDrawerDetail();
        loadGalleryPage(true);
    };
    syncDrawerFilterBadge();

    dfToggleBtn?.addEventListener('click', () => {
        dfPanel?.classList.toggle('is-hidden');
        syncDrawerFilterBadge();
    });

    document.getElementById('pixiv-df-mode')?.addEventListener('change', (e) => {
        getDrawerFilters().mode = e.target.value;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-order')?.addEventListener('change', (e) => {
        getDrawerFilters().order = e.target.value;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-ai')?.addEventListener('change', (e) => {
        getDrawerFilters().aiFilter = e.target.value;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-quality')?.addEventListener('change', (e) => {
        const val = e.target.value;
        const curDf = getDrawerFilters();
        if (val === 'off') {
            curDf.qualityBoost = false;
        } else {
            curDf.qualityBoost = true;
            curDf.qualityThreshold = val;
        }
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-min-likes')?.addEventListener('change', (e) => {
        const val = Math.max(0, Math.min(1000000, Math.floor(Number(e.target.value) || 0)));
        e.target.value = String(val);
        getDrawerFilters().minLikes = val;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-hide-manga')?.addEventListener('change', (e) => {
        getDrawerFilters().hideManga = e.target.checked;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-hide-ugoira')?.addEventListener('change', (e) => {
        getDrawerFilters().hideUgoira = e.target.checked;
        applyDrawerFilterChange();
    });
    document.getElementById('pixiv-df-reset')?.addEventListener('click', () => {
        const curDf = getDrawerFilters();
        curDf.mode = 'safe';
        curDf.order = 'date_d';
        curDf.aiFilter = 'all';
        curDf.hideManga = false;
        curDf.hideUgoira = false;
        curDf.qualityBoost = true;
        curDf.qualityThreshold = '1000users入り';
        curDf.minLikes = 0;

        const modeEl = document.getElementById('pixiv-df-mode');
        const orderEl = document.getElementById('pixiv-df-order');
        const aiEl = document.getElementById('pixiv-df-ai');
        const qualityEl = document.getElementById('pixiv-df-quality');
        const likesEl = document.getElementById('pixiv-df-min-likes');
        const mangaEl = document.getElementById('pixiv-df-hide-manga');
        const ugoiraEl = document.getElementById('pixiv-df-hide-ugoira');
        if (modeEl) modeEl.value = 'safe';
        if (orderEl) orderEl.value = 'date_d';
        if (aiEl) aiEl.value = 'all';
        if (qualityEl) qualityEl.value = '1000users入り';
        if (likesEl) likesEl.value = '0';
        if (mangaEl) mangaEl.checked = false;
        if (ugoiraEl) ugoiraEl.checked = false;
        applyDrawerFilterChange();
    });

    document.getElementById('pixiv-drawer-refresh')?.addEventListener('click', () => {
        closeDrawerDetail();
        if (galleryState.tab === 'following') {
            loadFollowingArtists(true);
            return;
        }
        loadGalleryPage(true);
    });

    const triggerDrawerSearch = () => {
        closeDrawerDetail();
        const val = document.getElementById('pixiv-drawer-word')?.value.trim() || '';
        galleryState.tab = 'search';
        galleryState.searchKeyword = val;
        galleryState.keyword = val;
        syncDrawerTabButtons();
        renderSavedTagsUI();
        loadGalleryPage(true);
    };

    document.getElementById('pixiv-drawer-search-type')?.addEventListener('change', (e) => {
        galleryState.searchType = e.target.value === 'user' ? 'user' : 'illust';
        const wordInput = document.getElementById('pixiv-drawer-word');
        if (wordInput) {
            wordInput.placeholder = galleryState.searchType === 'user'
                ? '输入画师昵称、UID 或主页链接'
                : '输入 Tag、作品 ID 或 Pixiv 链接';
        }
        if (galleryState.tab === 'search' && (wordInput?.value.trim() || galleryState.searchKeyword)) {
            triggerDrawerSearch();
        }
    });

    document.getElementById('pixiv-drawer-go')?.addEventListener('click', triggerDrawerSearch);
    document.getElementById('pixiv-drawer-word')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            triggerDrawerSearch();
        }
    });

    document.getElementById('pixiv-drawer-rank-mode')?.addEventListener('change', (e) => {
        closeDrawerDetail();
        galleryState.rankingMode = e.target.value || 'daily';
        loadGalleryPage(true);
    });

    document.getElementById('pixiv-drawer-following-rest')?.addEventListener('change', (e) => {
        closeDrawerDetail();
        galleryState.followingRest = e.target.value === 'hide' ? 'hide' : 'show';
        galleryState.followingUsers = [];
        galleryState.followingLoaded = false;
        loadFollowingArtists(true);
    });

    document.getElementById('pixiv-drawer-subview-back')?.addEventListener('click', () => {
        goBackInDrawer();
    });

    document.getElementById('pixiv-drawer-follow-artist')?.addEventListener('click', async (e) => {
        const targetId = galleryState.artistId;
        if (!targetId) return;
        const btn = e.currentTarget;
        const isUnfollow = btn.dataset.followed === '1';
        const res = await toggleFollowArtist(targetId, isUnfollow ? 'remove' : 'add');
        if (res !== null) {
            if (res) {
                if (!galleryState.followingUsers.some((u) => String(u.userId) === String(targetId))) {
                    galleryState.followingUsers.unshift({
                        userId: String(targetId),
                        userName: galleryState.artistName || `User ${targetId}`,
                    });
                }
            } else {
                galleryState.followingUsers = galleryState.followingUsers.filter((u) => String(u.userId) !== String(targetId));
            }
            btn.dataset.followed = res ? '1' : '0';
            btn.classList.toggle('is-followed', res);
            btn.textContent = res ? '已关注' : '关注';
        }
    });

    document.getElementById('pixiv-drawer-block-artist')?.addEventListener('click', () => {
        const targetId = galleryState.artistId;
        if (!targetId) return;
        toggleBlockArtist(targetId, galleryState.artistName || '');
    });

    document.getElementById('pixiv-drawer-artist')?.addEventListener('change', (e) => {
        closeDrawerDetail();
        galleryState.artistId = e.target.value;
        syncDrawerTabButtons();
        loadGalleryPage(true);
    });

    document.getElementById('pixiv-drawer-following-unfollow')?.addEventListener('click', async () => {
        const targetId = galleryState.artistId;
        if (!targetId) return;
        const res = await toggleFollowArtist(targetId, 'remove');
        if (res === false) {
            galleryState.followingUsers = galleryState.followingUsers.filter((u) => String(u.userId) !== String(targetId));
            runtimeFlags.cachedFollowedUserIds = null;
            renderFollowingArtistOptions();
            loadGalleryPage(true);
        }
    });

    document.getElementById('pixiv-drawer-following-block')?.addEventListener('click', () => {
        const targetId = galleryState.artistId;
        if (!targetId) return;
        const userObj = galleryState.followingUsers.find((u) => String(u.userId) === String(targetId));
        toggleBlockArtist(targetId, userObj?.userName || '');
    });

    document.querySelectorAll('#pixiv-gallery-drawer .pixiv-tab-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const prevTab = galleryState.tab;
            const nextTab = btn.dataset.tab || 'ranking';
            drawerBackStack.length = 0;
            if (nextTab === prevTab) {
                closeDrawerDetail();
                return;
            }

            closeDrawerDetail();
            saveTabSnapshot();
            galleryState.tab = nextTab;

            if (nextTab === 'chat') {
                const input = document.getElementById('pixiv-drawer-word');
                if (input) input.value = runtimeFlags.lastChatWord;
                galleryState.keyword = runtimeFlags.lastChatWord;
            } else if (nextTab === 'search') {
                const input = document.getElementById('pixiv-drawer-word');
                if (input) input.value = galleryState.searchKeyword;
                galleryState.keyword = galleryState.searchKeyword;
            }

            syncDrawerTabButtons();
            if (nextTab === 'following') {
                if (!galleryState.followingLoaded) {
                    loadFollowingArtists(true);
                } else {
                    renderFollowingArtistOptions();
                    if (!restoreTabSnapshot(nextTab)) {
                        loadGalleryPage(true);
                    } else {
                        renderGalleryGrid();
                    }
                }
            } else if (!restoreTabSnapshot(nextTab)) {
                loadGalleryPage(true);
            } else {
                renderGalleryGrid();
            }
        });
    });
}

export function renderFollowingArtistOptions() {
    const select = document.getElementById('pixiv-drawer-artist');
    if (!select) return;
    const s = getSettings();
    const blockedSet = new Set(
        s.blockedUsers.map((u) => (typeof u === 'object' && u ? String(u.id) : String(u))),
    );
    const filtered = galleryState.followingUsers.filter((u) => {
        const uid = String(u.userId || '');
        if (blockedSet.has(uid)) return false;
        if (s.hideNoIllustArtists && u.hasIllusts === false) return false;
        return true;
    });

    if (!filtered.length) {
        select.innerHTML = '<option value="">无匹配画师</option>';
        galleryState.artistId = '';
        return;
    }
    select.innerHTML = filtered
        .map((u) => `<option value="${escapeHtml(u.userId)}">${escapeHtml(u.userName)} (${escapeHtml(u.userId)})</option>`)
        .join('');
    if (galleryState.artistId && filtered.some((u) => u.userId === galleryState.artistId)) {
        select.value = galleryState.artistId;
    } else {
        galleryState.artistId = filtered[0].userId;
        select.value = galleryState.artistId;
    }
}

export async function loadFollowingArtists(forceReload = false) {
    const select = document.getElementById('pixiv-drawer-artist');
    const grid = document.getElementById('pixiv-drawer-grid');
    if (!select) return;

    if (!forceReload && galleryState.followingLoaded && galleryState.followingUsers.length > 0) {
        if (getSettings().hideNoIllustArtists && galleryState.followingUsers.some((u) => typeof u.hasIllusts !== 'boolean')) {
            await checkUsersHasIllusts(galleryState.followingUsers);
        }
        renderFollowingArtistOptions();
        return;
    }

    select.innerHTML = '<option value="">正在拉取关注画师...</option>';
    try {
        const rest = galleryState.followingRest === 'hide' ? 'hide' : 'show';
        const resp = await fetch(`${getApiBase()}/following?limit=100&rest=${rest}`);
        const data = await resp.json();
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }
        const users = Array.isArray(data.users) ? data.users : [];
        galleryState.followingUsers = users;
        galleryState.followingLoaded = true;

        if (!users.length) {
            select.innerHTML = `<option value="">暂无${rest === 'hide' ? '悄悄' : '公开'}关注的画师</option>`;
            if (grid) grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">未获取到关注画师（请确认已保存有效 Cookie）</div>';
            return;
        }

        if (getSettings().hideNoIllustArtists) {
            await checkUsersHasIllusts(users);
        }

        renderFollowingArtistOptions();
        loadGalleryPage(true);
    } catch (err) {
        select.innerHTML = `<option value="">拉取失败：${escapeHtml(err?.message)}</option>`;
        if (grid) grid.innerHTML = `<div class="pixiv-auto-status" style="grid-column:1/-1;">${escapeHtml(err?.message || '请先配置并保存 Cookie')}</div>`;
    }
}

export function searchTagInDrawer(tag) {
    const clean = String(tag || '').trim();
    if (!clean) return;
    document.getElementById('pixiv-lightbox')?.classList.add('is-hidden');
    const drawer = document.getElementById('pixiv-gallery-drawer');
    drawer?.classList.remove('is-hidden');
    galleryState.tab = 'search';
    galleryState.searchType = 'illust';
    const typeSelect = document.getElementById('pixiv-drawer-search-type');
    if (typeSelect) typeSelect.value = 'illust';
    galleryState.searchKeyword = clean;
    galleryState.keyword = clean;
    const input = document.getElementById('pixiv-drawer-word');
    if (input) input.value = clean;
    syncDrawerTabButtons();
    renderSavedTagsUI();
    loadGalleryPage(true);
}

function pushDrawerHistory() {
    const grid = document.getElementById('pixiv-drawer-grid');
    drawerBackStack.push({
        tab: galleryState.tab,
        items: [...galleryState.items],
        page: galleryState.page,
        keyword: galleryState.keyword,
        searchKeyword: galleryState.searchKeyword,
        rankingMode: galleryState.rankingMode,
        artistId: galleryState.artistId,
        artistName: galleryState.artistName,
        recommendId: galleryState.recommendId,
        recommendTitle: galleryState.recommendTitle,
        scrollTop: grid && !grid.classList.contains('is-hidden')
            ? grid.scrollTop
            : (drawerDetailState.scrollTopBeforeDetail || 0),
        detail: drawerDetailState.illust
            ? {
                illust: drawerDetailState.illust,
                list: [...drawerDetailState.list],
                listIndex: drawerDetailState.listIndex,
                pages: [...drawerDetailState.pages],
            }
            : null,
    });
    if (drawerBackStack.length > 15) {
        drawerBackStack.shift();
    }
}

function goBackInDrawer() {
    closeDrawerDetail();
    const prev = drawerBackStack.pop();
    if (!prev) {
        galleryState.tab = 'discovery';
        syncDrawerTabButtons();
        if (!restoreTabSnapshot('discovery')) {
            loadGalleryPage(true);
        } else {
            renderGalleryGrid();
        }
        return;
    }
    galleryState.tab = prev.tab;
    galleryState.items = prev.items;
    galleryState.page = prev.page;
    galleryState.keyword = prev.keyword;
    galleryState.searchKeyword = prev.searchKeyword;
    galleryState.rankingMode = prev.rankingMode;
    galleryState.artistId = prev.artistId;
    galleryState.artistName = prev.artistName;
    galleryState.recommendId = prev.recommendId;
    galleryState.recommendTitle = prev.recommendTitle;
    syncDrawerTabButtons();
    renderGalleryGrid();
    const grid = document.getElementById('pixiv-drawer-grid');
    if (grid) grid.scrollTop = prev.scrollTop || 0;
    if (prev.detail?.illust) {
        openDrawerDetail(prev.detail.illust, prev.detail.list, prev.detail.listIndex);
    }
}

export function openArtistInDrawer(userId, userName = '') {
    const drawer = document.getElementById('pixiv-gallery-drawer');
    if (!drawer) return;
    if (galleryState.items.length > 0 && !(galleryState.tab === 'artist' && String(galleryState.artistId) === String(userId) && !drawerDetailState.illust)) {
        pushDrawerHistory();
    }
    closeDrawerDetail();
    drawer.classList.remove('is-hidden');
    galleryState.tab = 'artist';
    galleryState.artistId = String(userId);
    galleryState.artistName = userName || `User ${userId}`;
    syncDrawerTabButtons();
    loadGalleryPage(true);
}

export function openRecommendInDrawer(illustId, title = '') {
    const drawer = document.getElementById('pixiv-gallery-drawer');
    if (!drawer) return;
    if (galleryState.items.length > 0 && !(galleryState.tab === 'recommend' && String(galleryState.recommendId) === String(illustId) && !drawerDetailState.illust)) {
        pushDrawerHistory();
    }
    closeDrawerDetail();
    drawer.classList.remove('is-hidden');
    galleryState.tab = 'recommend';
    galleryState.recommendId = String(illustId);
    galleryState.recommendTitle = title || `#${illustId}`;
    syncDrawerTabButtons();
    loadGalleryPage(true);
}

function saveTabSnapshot() {
    if (!tabSnapshots[galleryState.tab]) return;
    tabSnapshots[galleryState.tab] = {
        items: galleryState.items,
        page: galleryState.page,
        keyword: galleryState.tab === 'search' || galleryState.tab === 'chat' ? galleryState.keyword : '',
        rankingMode: galleryState.tab === 'ranking' ? galleryState.rankingMode : '',
    };
}

function restoreTabSnapshot(tab) {
    const snap = tabSnapshots[tab];
    if (!snap || !snap.items.length) return false;
    if ((tab === 'search' || tab === 'chat') && snap.keyword !== galleryState.keyword) return false;
    if (tab === 'ranking' && snap.rankingMode !== galleryState.rankingMode) return false;
    galleryState.page = snap.page;
    galleryState.items = snap.items;
    return true;
}

function clampDrawerPosition(drawer) {
    if (!drawer) return;
    const s = getSettings();
    if (!Number.isFinite(s.drawerX) || !Number.isFinite(s.drawerY)) return;
    const w = drawer.offsetWidth || 360;
    const maxLeft = Math.max(0, window.innerWidth - w);
    const maxTop = Math.max(0, window.innerHeight - 60);
    drawer.style.right = 'auto';
    drawer.style.left = `${Math.min(maxLeft, Math.max(0, s.drawerX))}px`;
    drawer.style.top = `${Math.min(maxTop, Math.max(0, s.drawerY))}px`;
}

export function openGalleryDrawer() {
    const drawer = document.getElementById('pixiv-gallery-drawer');
    if (!drawer) return;
    drawer.classList.remove('is-hidden');
    clampDrawerPosition(drawer);
    syncDrawerTabButtons();
    if (galleryState.items.length === 0) {
        loadGalleryPage(true);
    }
}

function setupDrawerDrag(drawer) {
    const handle = drawer?.querySelector('.pixiv-drawer-top');
    if (!drawer || !handle) return;

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, a')) return;
        dragging = true;
        moved = false;
        const rect = drawer.getBoundingClientRect();
        drawer.style.right = 'auto';
        drawer.style.left = `${rect.left}px`;
        drawer.style.top = `${rect.top}px`;
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        handle.setPointerCapture?.(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        const maxLeft = Math.max(0, window.innerWidth - drawer.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - 60);
        const nextLeft = Math.min(maxLeft, Math.max(0, origLeft + dx));
        const nextTop = Math.min(maxTop, Math.max(0, origTop + dy));
        drawer.style.left = `${nextLeft}px`;
        drawer.style.top = `${nextTop}px`;
    });

    const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (!moved) return;
        const s = getSettings();
        s.drawerX = parseFloat(drawer.style.left);
        s.drawerY = parseFloat(drawer.style.top);
        saveSettingsDebounced();
    };
    handle.addEventListener('pointerup', stopDrag);
    handle.addEventListener('pointercancel', stopDrag);
    window.addEventListener('resize', () => clampDrawerPosition(drawer));
    clampDrawerPosition(drawer);
}

function isMobileViewport() {
    return window.innerWidth <= 1000 || Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
}

function clampFabPosition(fab) {
    if (!fab) return;
    const s = getSettings();
    const mobile = isMobileViewport();
    const x = mobile ? s.mobileFabX : s.fabX;
    const y = mobile ? s.mobileFabY : s.fabY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
        fab.style.left = '';
        fab.style.top = '';
        fab.style.right = '';
        fab.style.bottom = '';
        return;
    }
    const vw = document.documentElement?.clientWidth || window.innerWidth;
    const vh = document.documentElement?.clientHeight || window.innerHeight;
    const w = fab.offsetWidth || 42;
    const h = fab.offsetHeight || 42;
    const margin = 12;
    const maxLeft = Math.max(margin, vw - w - margin);
    const maxTop = Math.max(margin, vh - h - margin);
    fab.style.right = 'auto';
    fab.style.bottom = 'auto';
    fab.style.left = `${Math.min(maxLeft, Math.max(margin, x))}px`;
    fab.style.top = `${Math.min(maxTop, Math.max(margin, y))}px`;
}

function setupFabDrag(fab) {
    if (!fab) return;

    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    const clampFab = () => clampFabPosition(fab);

    fab.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const rect = fab.getBoundingClientRect();
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        fab.setPointerCapture?.(e.pointerId);
    });

    fab.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 6) return;
        moved = true;
        const w = fab.offsetWidth || 42;
        const h = fab.offsetHeight || 42;
        const maxLeft = Math.max(0, window.innerWidth - w);
        const maxTop = Math.max(0, window.innerHeight - h);
        fab.style.right = 'auto';
        fab.style.bottom = 'auto';
        fab.style.left = `${Math.min(maxLeft, Math.max(0, origLeft + dx))}px`;
        fab.style.top = `${Math.min(maxTop, Math.max(0, origTop + dy))}px`;
    });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (!moved) return;
        const s = getSettings();
        const nextX = parseFloat(fab.style.left);
        const nextY = parseFloat(fab.style.top);
        if (isMobileViewport()) {
            s.mobileFabX = nextX;
            s.mobileFabY = nextY;
        } else {
            s.fabX = nextX;
            s.fabY = nextY;
        }
        saveSettingsDebounced();
    };
    fab.addEventListener('pointerup', endDrag);
    fab.addEventListener('pointercancel', endDrag);

    fab.addEventListener('click', (e) => {
        if (moved) {
            e.stopImmediatePropagation();
            e.preventDefault();
            moved = false;
        }
    }, true);

    window.addEventListener('resize', clampFab);
    clampFab();
}

export function applyFabVisibility() {
    const fab = document.getElementById('pixiv-gallery-fab');
    if (!fab) return;
    const show = Boolean(getSettings().showFab);
    fab.classList.toggle('is-hidden', !show);
    if (show) clampFabPosition(fab);
}

export function syncDrawerTabButtons() {
    document.querySelectorAll('#pixiv-gallery-drawer .pixiv-tab-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.tab === galleryState.tab);
    });
    const searchBar = document.getElementById('pixiv-drawer-search-bar');
    const savedTagsBar = document.getElementById('pixiv-drawer-saved-tags');
    const filterBar = document.getElementById('pixiv-drawer-filter-bar');
    const artistBar = document.getElementById('pixiv-drawer-artist-bar');
    const rankSel = document.getElementById('pixiv-drawer-rank-mode');
    const subBackBtn = document.getElementById('pixiv-drawer-subview-back');
    const ctxLabel = document.getElementById('pixiv-drawer-context-label');
    const followBtn = document.getElementById('pixiv-drawer-follow-artist');

    const isDiscovery = galleryState.tab === 'discovery';
    const isRanking = galleryState.tab === 'ranking';
    const isFollowing = galleryState.tab === 'following';
    const isBookmarks = galleryState.tab === 'bookmarks';
    const isArtist = galleryState.tab === 'artist';
    const isRecommend = galleryState.tab === 'recommend';
    const showSearchArea = !(isDiscovery || isFollowing || isBookmarks || isRanking || isArtist || isRecommend);

    searchBar?.classList.toggle('is-hidden', !showSearchArea);
    savedTagsBar?.classList.toggle('is-hidden', galleryState.tab !== 'search');
    document.getElementById('pixiv-drawer-search-type')?.classList.toggle('is-hidden', galleryState.tab !== 'search');
    artistBar?.classList.toggle('is-hidden', !isFollowing);
    filterBar?.classList.toggle('is-hidden', !(isRanking || isArtist || isRecommend));

    subBackBtn?.classList.toggle('is-hidden', !isArtist && !isRecommend);
    rankSel?.classList.toggle('is-hidden', !isRanking);
    ctxLabel?.classList.toggle('is-hidden', !isArtist && !isRecommend);
    followBtn?.classList.toggle('is-hidden', !isArtist);
    document.getElementById('pixiv-drawer-block-artist')?.classList.toggle('is-hidden', !isArtist);

    if (rankSel) rankSel.value = galleryState.rankingMode;
    if (ctxLabel) {
        ctxLabel.textContent = isArtist
            ? `画师：${galleryState.artistName || galleryState.artistId}`
            : (isRecommend ? `相似于：${galleryState.recommendTitle}` : '');
    }
    if (followBtn) {
        const alreadyFollowed = galleryState.followingUsers.some((u) => String(u.userId) === String(galleryState.artistId));
        followBtn.dataset.followed = alreadyFollowed ? '1' : '0';
        followBtn.classList.toggle('is-followed', alreadyFollowed);
        followBtn.textContent = alreadyFollowed ? '已关注' : '关注';
    }
    const artistBlockBtn = document.getElementById('pixiv-drawer-block-artist');
    if (artistBlockBtn) {
        const blocked = isArtistBlocked(galleryState.artistId);
        artistBlockBtn.classList.toggle('is-blocked', blocked);
        artistBlockBtn.textContent = blocked ? '已屏蔽' : '屏蔽';
    }
    const followingBlockBtn = document.getElementById('pixiv-drawer-following-block');
    if (followingBlockBtn) {
        const blocked = isArtistBlocked(galleryState.artistId);
        followingBlockBtn.classList.toggle('is-blocked', blocked);
        followingBlockBtn.textContent = blocked ? '已屏蔽' : '屏蔽';
    }
}

export async function loadGalleryPage(reset = false) {
    const grid = document.getElementById('pixiv-drawer-grid');
    if (!grid || galleryState.loading) return;

    if (reset) {
        galleryState.page = 1;
        galleryState.items = [];
        grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">正在加载 Pixiv 图片...</div>';
    }

    galleryState.loading = true;
    try {
        const df = getDrawerFilters();
        let url = '';
        let usedWord = '';

        const rawInput = galleryState.tab === 'search'
            ? (galleryState.keyword || document.getElementById('pixiv-drawer-word')?.value || '')
            : '';

        if (galleryState.tab === 'search' && galleryState.searchType === 'user') {
            const nick = rawInput.trim();
            if (!nick) {
                grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">请输入画师昵称、UID 或主页链接</div>';
                return;
            }
            const uResp = await fetch(`${getApiBase()}/search/users?nick=${encodeURIComponent(nick)}&p=${galleryState.page}`);
            const uData = await uResp.json();
            if (!uResp.ok || !uData?.ok) {
                throw new Error(uData?.error || `HTTP ${uResp.status}`);
            }
            let newUsers = Array.isArray(uData.users) ? uData.users : [];
            if (getSettings().hideNoIllustArtists && newUsers.length > 0) {
                await checkUsersHasIllusts(newUsers);
                newUsers = newUsers.filter((u) => u.hasIllusts !== false);
            }
            if (reset) {
                galleryState.userResults = newUsers;
            } else {
                const seenU = new Set(galleryState.userResults.map((u) => String(u.userId)));
                galleryState.userResults = [...galleryState.userResults, ...newUsers.filter((u) => !seenU.has(String(u.userId)))];
            }
            renderUserSearchGrid();
            return;
        }

        const directId = galleryState.tab === 'search' ? extractIllustIdFromInput(rawInput) : '';
        if (directId) {
            const detail = await fetchIllustDetail(directId, '');
            galleryState.items = [{
                ...detail,
                thumb: detail.urls?.small || detail.urls?.thumb || detail.urls?.regular || '',
            }];
            renderGalleryGrid();
            return;
        }

        if (galleryState.tab === 'following' || galleryState.tab === 'artist') {
            if (!galleryState.artistId) {
                grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">请先选择一位画师</div>';
                return;
            }
            url = `${getApiBase()}/artist/${encodeURIComponent(galleryState.artistId)}/illusts?mode=${encodeURIComponent(df.mode)}&p=${galleryState.page}`;
        } else if (galleryState.tab === 'recommend') {
            if (!galleryState.recommendId) return;
            url = `${getApiBase()}/illust/${encodeURIComponent(galleryState.recommendId)}/recommend?mode=${encodeURIComponent(df.mode)}&limit=24`;
        } else if (galleryState.tab === 'bookmarks') {
            url = `${getApiBase()}/bookmarks?tag=&mode=${encodeURIComponent(df.mode)}&p=${galleryState.page}`;
        } else if (galleryState.tab === 'discovery') {
            url = `${getApiBase()}/discovery?mode=${encodeURIComponent(df.mode)}&limit=48`;
        } else if (galleryState.tab === 'ranking') {
            const baseRank = galleryState.rankingMode || 'daily';
            const rankMode = df.mode === 'r18' && (baseRank === 'daily' || baseRank === 'weekly')
                ? `${baseRank}_r18`
                : baseRank;
            url = `${getApiBase()}/ranking?mode=${encodeURIComponent(rankMode)}&p=${galleryState.page}`;
        } else {
            const rawKw = galleryState.tab === 'chat'
                ? (galleryState.keyword || runtimeFlags.lastChatWord)
                : (galleryState.searchKeyword || galleryState.keyword || '女の子');
            usedWord = normalizeSearchWord(rawKw) || '女の子';
            const qs = new URLSearchParams({
                word: usedWord,
                mode: df.mode,
                order: df.order,
                quality: df.qualityBoost ? '1' : '0',
                quality_tag: df.qualityThreshold || '1000users入り',
                p: String(galleryState.page),
            });
            url = `${getApiBase()}/search?${qs.toString()}`;
        }

        const resp = await fetch(url);
        const data = await resp.json();
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }

        const newItems = await filterItemsWithMinLikes(Array.isArray(data.items) ? data.items : [], { filterConfig: df });
        if (reset) {
            galleryState.items = newItems;
        } else {
            const seenIds = new Set(galleryState.items.map((it) => String(it.id)));
            const deduped = newItems.filter((it) => !seenIds.has(String(it.id)));
            galleryState.items = [...galleryState.items, ...deduped];
        }
        if (tabSnapshots[galleryState.tab]) {
            tabSnapshots[galleryState.tab] = {
                items: galleryState.items,
                page: galleryState.page,
                keyword: galleryState.tab === 'search' || galleryState.tab === 'chat' ? usedWord : '',
                rankingMode: galleryState.tab === 'ranking' ? galleryState.rankingMode : '',
            };
        }
        renderGalleryGrid();
    } catch (err) {
        if (reset) {
            grid.innerHTML = `<div class="pixiv-auto-status" style="grid-column:1/-1;">加载失败：${escapeHtml(err?.message)}</div>`;
        }
    } finally {
        galleryState.loading = false;
    }
}

function closeDrawerDetail() {
    const drawer = document.getElementById('pixiv-gallery-drawer');
    const grid = document.getElementById('pixiv-drawer-grid');
    const detail = document.getElementById('pixiv-drawer-detail');
    detail?.querySelectorAll('.pixiv-detail-img').forEach((img) => img._ugoiraCleanup?.());
    drawer?.classList.remove('is-in-detail');
    if (detail) {
        detail.classList.add('is-hidden');
        detail.innerHTML = '';
    }
    if (grid) {
        grid.classList.remove('is-hidden');
        if (Number.isFinite(drawerDetailState.scrollTopBeforeDetail)) {
            grid.scrollTop = drawerDetailState.scrollTopBeforeDetail;
        }
    }
    drawerDetailState.illust = null;
    drawerDetailState.pages = [];
}

async function openDrawerDetail(illust, list = [], listIndex = -1) {
    if (!illust) return;
    const drawer = document.getElementById('pixiv-gallery-drawer');
    const grid = document.getElementById('pixiv-drawer-grid');
    const detail = document.getElementById('pixiv-drawer-detail');
    if (!detail) {
        openLightbox(illust, list, listIndex);
        return;
    }

    if (grid && !grid.classList.contains('is-hidden')) {
        drawerDetailState.scrollTopBeforeDetail = grid.scrollTop;
    }
    drawerDetailState.illust = illust;
    drawerDetailState.list = Array.isArray(list) ? list : [];
    drawerDetailState.listIndex = listIndex >= 0
        ? listIndex
        : drawerDetailState.list.findIndex((it) => String(it?.id) === String(illust?.id));
    drawerDetailState.pages = [];

    drawer?.classList.add('is-in-detail');
    grid?.classList.add('is-hidden');
    detail.classList.remove('is-hidden');
    detail.scrollTop = 0;

    const renderDetailContent = () => {
        const cur = drawerDetailState.illust;
        if (!cur || !detail.isConnected) return;
        const canStep = drawerDetailState.list.length > 1;
        const liked = Boolean(cur.isBookmarked || cur.isLiked);
        const alreadyFollowed = cur.userId
            ? galleryState.followingUsers.some((u) => String(u.userId) === String(cur.userId))
            : false;
        const pc = Number(cur.pageCount || 1);
        const pages = drawerDetailState.pages;
        const imgUrls = pages.length
            ? pages.map((p) => p.regular || p.small || p.original).filter(Boolean)
            : [cur.urls?.regular || cur.urls?.small || cur.urls?.thumb || cur.thumb].filter(Boolean);
        const tags = Array.isArray(cur.tags) ? cur.tags.filter(Boolean).slice(0, 16) : [];
        const showMetaRow = Boolean(cur.userId) || pc > 1;

        detail.innerHTML = `
            <div class="pixiv-detail-topbar">
                <button type="button" class="pixiv-auto-btn" data-dact="back"><i class="fa-solid fa-arrow-left" style="margin-right:4px;"></i>返回</button>
                <span class="pixiv-detail-title" title="${escapeHtml(cur.title || '')}">${escapeHtml(cur.title || `Pixiv #${cur.id}`)}</span>
                ${cur.userId ? `<button type="button" class="pixiv-auto-btn ${alreadyFollowed ? 'is-followed' : ''}" data-dact="follow" data-followed="${alreadyFollowed ? '1' : '0'}">${alreadyFollowed ? '已关注' : '关注'}</button><button type="button" class="pixiv-auto-btn ${isArtistBlocked(cur.userId) ? 'is-blocked' : ''}" data-dact="block-artist" data-block-uid="${escapeHtml(cur.userId)}" title="屏蔽该画师">${isArtistBlocked(cur.userId) ? '已屏蔽' : '屏蔽'}</button>` : ''}
                <div class="pixiv-detail-nav">
                    <button type="button" class="pixiv-auto-btn" data-dact="prev" ${canStep ? '' : 'disabled'} title="上一张"><i class="fa-solid fa-chevron-left"></i></button>
                    <button type="button" class="pixiv-auto-btn" data-dact="next" ${canStep ? '' : 'disabled'} title="下一张"><i class="fa-solid fa-chevron-right"></i></button>
                </div>
            </div>
            ${showMetaRow ? `
            <div class="pixiv-detail-meta">
                ${cur.userId ? `<button type="button" class="pixiv-artist-btn" data-dact="artist" title="查看画师 ${escapeHtml(cur.userName || cur.userId)} 的作品">by ${escapeHtml(cur.userName || cur.userId)}</button>` : '<span></span>'}
                ${pc > 1 ? `<span class="pixiv-detail-page-badge">${pc}P</span>` : ''}
            </div>` : ''}
            <div class="pixiv-detail-actions">
                <button type="button" class="pixiv-auto-btn ${liked ? 'is-fav' : ''}" data-dact="like" title="Pixiv 收藏">收藏</button>
                <button type="button" class="pixiv-auto-btn" data-dact="insert" title="附着到当前 AI 回复">插图</button>
                <button type="button" class="pixiv-auto-btn" data-dact="recommend" title="相似作品推荐">相似</button>
                <a class="pixiv-auto-btn" href="https://www.pixiv.net/artworks/${encodeURIComponent(cur.id)}" target="_blank" rel="noopener noreferrer">原帖</a>
            </div>
            <div class="pixiv-detail-images">
                ${imgUrls.map((u, pIdx) => `
                    <div class="pixiv-detail-img-wrap" data-page-idx="${pIdx}">
                        <img class="pixiv-detail-img" src="${escapeHtml(proxyImg(u))}" alt="${escapeHtml(cur.title || '')}" loading="lazy" />
                        ${imgUrls.length > 1 ? `<span class="pixiv-detail-img-num">${pIdx + 1} / ${imgUrls.length}</span>` : ''}
                    </div>
                `).join('')}
            </div>
            ${tags.length ? `<div class="pixiv-detail-tags">${tags.map((t) => `<button type="button" class="pixiv-tag-pill" data-pixiv-tag="${escapeHtml(t)}" title="点击操作 Tag：${escapeHtml(t)}">#${escapeHtml(t)}</button>`).join('')}</div>` : ''}
        `;

        if (Number(cur.illustType) === 2) {
            const firstImg = detail.querySelector('.pixiv-detail-img');
            if (firstImg) startUgoiraPlayer(firstImg, cur.id);
        }

        detail.querySelector('[data-dact="back"]')?.addEventListener('click', closeDrawerDetail);
        detail.querySelector('[data-dact="prev"]')?.addEventListener('click', () => {
            if (!canStep) return;
            const prevIdx = (drawerDetailState.listIndex - 1 + drawerDetailState.list.length) % drawerDetailState.list.length;
            openDrawerDetail(drawerDetailState.list[prevIdx], drawerDetailState.list, prevIdx);
        });
        detail.querySelector('[data-dact="next"]')?.addEventListener('click', () => {
            if (!canStep) return;
            const nextIdx = (drawerDetailState.listIndex + 1) % drawerDetailState.list.length;
            openDrawerDetail(drawerDetailState.list[nextIdx], drawerDetailState.list, nextIdx);
        });
        detail.querySelector('[data-dact="artist"]')?.addEventListener('click', () => {
            if (cur.userId) openArtistInDrawer(cur.userId, cur.userName || '');
        });
        detail.querySelector('[data-dact="follow"]')?.addEventListener('click', async (e) => {
            if (!cur.userId) return;
            const btn = e.currentTarget;
            const isUnfollow = btn.dataset.followed === '1';
            const res = await toggleFollowArtist(cur.userId, isUnfollow ? 'remove' : 'add');
            if (res !== null) {
                if (res) {
                    if (!galleryState.followingUsers.some((u) => String(u.userId) === String(cur.userId))) {
                        galleryState.followingUsers.unshift({
                            userId: String(cur.userId),
                            userName: cur.userName || `User ${cur.userId}`,
                        });
                    }
                } else {
                    galleryState.followingUsers = galleryState.followingUsers.filter((u) => String(u.userId) !== String(cur.userId));
                }
                btn.dataset.followed = res ? '1' : '0';
                btn.classList.toggle('is-followed', res);
                btn.textContent = res ? '已关注' : '关注';
                syncDrawerTabButtons();
            }
        });
        detail.querySelector('[data-dact="block-artist"]')?.addEventListener('click', () => {
            if (!cur.userId) return;
            toggleBlockArtist(cur.userId, cur.userName || '');
        });
        detail.querySelector('[data-dact="like"]')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const res = await togglePixivBookmark(cur, null);
            if (res !== null) {
                btn.classList.toggle('is-fav', res);
                btn.textContent = '收藏';
            }
        });
        detail.querySelector('[data-dact="insert"]')?.addEventListener('click', async () => {
            await attachIllustToLastAiMessage(cur);
        });
        detail.querySelector('[data-dact="recommend"]')?.addEventListener('click', () => {
            if (cur.id) openRecommendInDrawer(cur.id, cur.title || `#${cur.id}`);
        });

        detail.querySelectorAll('.pixiv-detail-img-wrap').forEach((wrap) => {
            wrap.addEventListener('click', () => {
                const pIdx = Number(wrap.dataset.pageIdx || 0);
                openLightbox(cur, drawerDetailState.list, drawerDetailState.listIndex, pIdx, drawerDetailState.pages);
            });
        });

        detail.querySelectorAll('.pixiv-tag-pill[data-pixiv-tag]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const tag = btn.dataset.pixivTag;
                if (tag) showTagActionPopover(btn, tag);
            });
        });
    };

    renderDetailContent();

    const targetId = String(illust.id || '');
    if (!illust.urls?.regular && targetId) {
        const full = await fetchIllustDetail(targetId, illust.thumb || '');
        if (String(drawerDetailState.illust?.id || '') === targetId) {
            drawerDetailState.illust = { ...illust, ...full };
            renderDetailContent();
        }
    }

    const curAfter = drawerDetailState.illust;
    if (curAfter && Number(curAfter.pageCount || 1) > 1 && String(curAfter.id || '') === targetId) {
        const pages = await fetchIllustPages(targetId);
        if (String(drawerDetailState.illust?.id || '') === targetId && pages.length > 0) {
            drawerDetailState.pages = pages;
            renderDetailContent();
        }
    }
}

function renderUserSearchGrid() {
    const grid = document.getElementById('pixiv-drawer-grid');
    if (!grid) return;
    if (!galleryState.userResults.length) {
        grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">未找到匹配的画师</div>';
        return;
    }

    grid.innerHTML = galleryState.userResults.map((u, idx) => {
        const followed = Boolean(u.isFollowed) || galleryState.followingUsers.some((f) => String(f.userId) === String(u.userId));
        const avatarHtml = u.profileImageUrl
            ? `<img class="pixiv-user-avatar" src="${escapeHtml(proxyImg(u.profileImageUrl))}" alt="" loading="lazy" />`
            : `<div class="pixiv-user-avatar pixiv-user-avatar-empty"><i class="fa-regular fa-user"></i></div>`;
        const previewsHtml = Array.isArray(u.illusts) && u.illusts.length
            ? `<div class="pixiv-user-previews">${u.illusts.map((it) => `<img src="${escapeHtml(proxyImg(it.thumb))}" alt="" loading="lazy" />`).join('')}</div>`
            : '';
        return `
        <div class="pixiv-user-card" data-uidx="${idx}">
            <div class="pixiv-user-card-head">
                ${avatarHtml}
                <div class="pixiv-user-card-info">
                    <div class="pixiv-user-card-name" title="${escapeHtml(u.userName)}">${escapeHtml(u.userName)}</div>
                    <div class="pixiv-user-card-id">UID: ${escapeHtml(u.userId)}</div>
                </div>
                <button type="button" class="pixiv-auto-btn ${followed ? 'is-followed' : ''}" data-uact="follow" data-followed="${followed ? '1' : '0'}">${followed ? '已关注' : '关注'}</button>
            </div>
            ${previewsHtml}
        </div>`;
    }).join('');

    grid.querySelectorAll('.pixiv-user-card').forEach((el) => {
        const idx = Number(el.dataset.uidx);
        const u = galleryState.userResults[idx];
        if (!u) return;

        el.addEventListener('click', (e) => {
            if (e.target.closest('[data-uact="follow"]')) return;
            openArtistInDrawer(u.userId, u.userName || '');
        });

        el.querySelector('[data-uact="follow"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const btn = e.currentTarget;
            const isUnfollow = btn.dataset.followed === '1';
            const res = await toggleFollowArtist(u.userId, isUnfollow ? 'remove' : 'add');
            if (res !== null) {
                u.isFollowed = res;
                runtimeFlags.cachedFollowedUserIds = null;
                if (res) {
                    if (!galleryState.followingUsers.some((f) => String(f.userId) === String(u.userId))) {
                        galleryState.followingUsers.unshift({ userId: String(u.userId), userName: u.userName || `User ${u.userId}` });
                    }
                } else {
                    galleryState.followingUsers = galleryState.followingUsers.filter((f) => String(f.userId) !== String(u.userId));
                }
                btn.dataset.followed = res ? '1' : '0';
                btn.classList.toggle('is-followed', res);
                btn.textContent = res ? '已关注' : '关注';
            }
        });
    });

    const moreWrap = document.createElement('div');
    moreWrap.style.cssText = 'grid-column: 1 / -1; display: flex; justify-content: center; padding: 6px 0 10px;';
    moreWrap.innerHTML = '<button id="pixiv-drawer-more" type="button" class="pixiv-auto-btn">加载下一页</button>';
    grid.appendChild(moreWrap);
    moreWrap.querySelector('#pixiv-drawer-more')?.addEventListener('click', () => {
        if (!galleryState.loading) {
            galleryState.page += 1;
            loadGalleryPage(false);
        }
    });
}

function renderGalleryGrid() {
    const grid = document.getElementById('pixiv-drawer-grid');
    if (!grid) return;
    if (!galleryState.items.length) {
        grid.innerHTML = '<div class="pixiv-auto-status" style="grid-column:1/-1;">暂无匹配作品</div>';
        return;
    }

    grid.innerHTML = galleryState.items.map((item, idx) => {
        const pc = Number(item.pageCount || 1);
        const isUgoira = Number(item.illustType) === 2;
        const badgeText = isUgoira ? 'GIF' : (pc > 1 ? `${pc}P` : '');
        const liked = Boolean(item.isBookmarked || item.isLiked);
        const blocked = isArtistBlocked(item.userId);
        return `
        <div class="pixiv-grid-item" data-idx="${idx}">
            <div class="pixiv-grid-thumb-wrap">
                <div class="pixiv-grid-badges">
                    ${badgeText ? `<span class="pixiv-grid-badge">${badgeText}</span>` : '<span></span>'}
                    <button type="button" class="pixiv-grid-heart ${liked ? 'is-fav' : ''}" data-gact="like" title="Pixiv 红心收藏"><i class="${liked ? 'fa-solid' : 'fa-regular'} fa-heart"></i></button>
                </div>
                <img class="pixiv-grid-thumb" src="${escapeHtml(proxyImg(item.thumb))}" alt="${escapeHtml(item.title)}" loading="lazy" />
            </div>
            <div class="pixiv-grid-meta">
                <div class="pixiv-grid-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</div>
                ${item.userId && galleryState.tab !== 'artist' ? `<button type="button" class="pixiv-artist-btn" data-gact="artist" style="text-align:left;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="查看画师 ${escapeHtml(item.userName || item.userId)} 的作品">by ${escapeHtml(item.userName || item.userId)}</button>` : ''}
                <div class="pixiv-grid-actions">
                    <button type="button" class="pixiv-auto-btn" data-gact="insert" title="附着到当前 AI 回复">插图</button>
                    <button type="button" class="pixiv-auto-btn ${blocked ? 'is-blocked' : ''}" data-gact="block" data-block-uid="${escapeHtml(item.userId || '')}" title="屏蔽该画师" ${item.userId ? '' : 'disabled'}>${blocked ? '已屏蔽' : '屏蔽'}</button>
                    <button type="button" class="pixiv-auto-btn" data-gact="recommend" title="相似作品推荐">相似</button>
                    <a class="pixiv-auto-btn" href="https://www.pixiv.net/artworks/${encodeURIComponent(item.id)}" target="_blank" rel="noopener noreferrer">原帖</a>
                </div>
            </div>
        </div>
    `;
    }).join('');

    grid.querySelectorAll('.pixiv-grid-item').forEach((el) => {
        const idx = Number(el.dataset.idx);
        const item = galleryState.items[idx];
        if (!item) return;

        el.querySelector('.pixiv-grid-thumb')?.addEventListener('click', () => {
            openDrawerDetail(item, galleryState.items, idx);
        });

        el.querySelector('[data-gact="like"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const btn = e.currentTarget;
            const res = await togglePixivBookmark(item, null);
            if (res !== null) {
                btn.classList.toggle('is-fav', res);
                btn.innerHTML = `<i class="${res ? 'fa-solid' : 'fa-regular'} fa-heart"></i>`;
            }
        });

        el.querySelector('[data-gact="artist"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (item.userId) openArtistInDrawer(item.userId, item.userName || '');
        });

        el.querySelector('[data-gact="insert"]')?.addEventListener('click', async () => {
            await attachIllustToLastAiMessage(item);
        });

        el.querySelector('[data-gact="block"]')?.addEventListener('click', () => {
            if (item.userId) toggleBlockArtist(item.userId, item.userName || '');
        });

        el.querySelector('[data-gact="recommend"]')?.addEventListener('click', () => {
            if (item.id) openRecommendInDrawer(item.id, item.title || `#${item.id}`);
        });
    });

    const canPaginate = ['discovery', 'ranking', 'following', 'artist', 'bookmarks', 'search', 'chat'].includes(galleryState.tab);
    if (canPaginate) {
        const moreWrap = document.createElement('div');
        moreWrap.style.cssText = 'grid-column: 1 / -1; display: flex; justify-content: center; padding: 6px 0 10px;';
        moreWrap.innerHTML = '<button id="pixiv-drawer-more" type="button" class="pixiv-auto-btn">加载下一页</button>';
        grid.appendChild(moreWrap);
        moreWrap.querySelector('#pixiv-drawer-more')?.addEventListener('click', () => {
            if (!galleryState.loading) {
                galleryState.page += 1;
                loadGalleryPage(false);
            }
        });
    }
}

export function syncFollowTabWord(word) {
    const clean = String(word || '').trim();
    if (!clean) return;
    const changed = runtimeFlags.lastChatWord !== clean;
    runtimeFlags.lastChatWord = clean;
    if (changed && tabSnapshots.chat) {
        tabSnapshots.chat.items = [];
        tabSnapshots.chat.page = 1;
        tabSnapshots.chat.keyword = clean;
    }
    if (galleryState.tab === 'chat' && galleryState.keyword !== clean) {
        galleryState.keyword = clean;
        const input = document.getElementById('pixiv-drawer-word');
        if (input) input.value = clean;
        const drawer = document.getElementById('pixiv-gallery-drawer');
        if (drawer && !drawer.classList.contains('is-hidden')) {
            loadGalleryPage(true);
        }
    }
}

export function syncBlockedButtonsInDom(userId, blocked) {
    const uid = String(userId || '').trim();
    if (!uid) return;
    document.querySelectorAll('[data-block-uid]').forEach((btn) => {
        if (btn.dataset.blockUid === uid) {
            btn.classList.toggle('is-blocked', blocked);
            btn.textContent = blocked ? '已屏蔽' : '屏蔽';
        }
    });
    if (String(galleryState.artistId || '') === uid) {
        ['pixiv-drawer-block-artist', 'pixiv-drawer-following-block'].forEach((id) => {
            const btn = document.getElementById(id);
            if (btn) {
                btn.classList.toggle('is-blocked', blocked);
                btn.textContent = blocked ? '已屏蔽' : '屏蔽';
            }
        });
    }
    if (lightboxState.illust && String(lightboxState.illust.userId || '') === uid) {
        const lbBlock = document.getElementById('pixiv-lb-block');
        if (lbBlock) {
            lbBlock.classList.toggle('is-blocked', blocked);
            lbBlock.textContent = blocked ? '已屏蔽' : '屏蔽';
        }
    }
}

export function toggleBlockArtist(userId, userName = '') {
    const uid = String(userId || '').trim();
    if (!uid) return false;
    const s = getSettings();
    const currentlyBlocked = isArtistBlocked(uid);
    if (currentlyBlocked) {
        s.blockedUsers = s.blockedUsers.filter((u) => {
            const id = typeof u === 'object' && u ? String(u.id) : String(u);
            return id !== uid;
        });
    } else {
        s.blockedUsers.push({ id: uid, name: userName || uid });
    }
    const nextBlocked = !currentlyBlocked;
    saveSettingsDebounced();
    poolCache.clear();
    runtimeFlags.cachedFollowedUserIds = null;
    renderBlockedUsersHandler?.();
    syncBlockedButtonsInDom(uid, nextBlocked);
    if (typeof toastr !== 'undefined') {
        if (nextBlocked) {
            toastr.info(`已屏蔽画师 ${userName || uid}（再次点击可取消）`);
        } else {
            toastr.success(`已取消屏蔽画师 ${userName || uid}`);
        }
    }
    return nextBlocked;
}
