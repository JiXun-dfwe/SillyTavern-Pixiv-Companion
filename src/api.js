import { getRequestHeaders, saveSettingsDebounced } from '../../../../../script.js';
import {
    getApiBase,
    CG_BOOST_TAGS,
    CG_EXCLUDE_TAGS,
    escapeHtml,
    galleryState,
    getSettings,
    poolCache,
    proxyImg,
    runtimeFlags,
    SCENE_BOOST_TAGS,
    SCENE_EXCLUDE_TAGS,
} from './state.js';

export async function fetchJsonSafe(url, options = {}) {
    const resp = await fetch(url, options);
    const text = await resp.text();
    let data = null;
    try {
        data = JSON.parse(text);
    } catch {
        if (text.trim().startsWith('<')) {
            throw new Error(`服务端未加载该接口 (HTTP ${resp.status})，请先重启 SillyTavern 服务端或检查独立代理地址`);
        }
        throw new Error(`服务端返回异常响应 (HTTP ${resp.status})`);
    }
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    return data;
}

export function filterBlockedItems(items, options = {}) {
    const s = getSettings();
    const fc = options.filterConfig || s;
    const isScene = Boolean(options.isScene && s.scenePurify);
    const isCg = Boolean(options.isCg);
    const blockedTagSet = new Set(
        s.blockedTags
            .split(/[,，\s]+/)
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean),
    );
    const blockedUserSet = new Set(
        s.blockedUsers.map((u) => (typeof u === 'object' && u ? String(u.id) : String(u))),
    );

    const baseFiltered = items.filter((item) => {
        if (item.userId && blockedUserSet.has(String(item.userId))) {
            return false;
        }
        if (fc.aiFilter === 'hide_ai' && Number(item.aiType) === 2) {
            return false;
        }
        if (fc.aiFilter === 'only_ai' && Number(item.aiType) !== 2) {
            return false;
        }
        if (fc.hideManga && Number(item.illustType) === 1) {
            return false;
        }
        if (fc.hideUgoira && Number(item.illustType) === 2) {
            return false;
        }
        if (blockedTagSet.size > 0 && Array.isArray(item.tags)) {
            for (const tag of item.tags) {
                if (blockedTagSet.has(String(tag).toLowerCase())) {
                    return false;
                }
            }
        }
        return true;
    });

    let result = baseFiltered;
    if (isScene && result.length) {
        const scenePurified = result.filter((item) => {
            if (!Array.isArray(item.tags)) return true;
            for (const tag of item.tags) {
                if (SCENE_EXCLUDE_TAGS.has(String(tag).toLowerCase())) {
                    return false;
                }
            }
            return true;
        });
        if (scenePurified.length > 0) result = scenePurified;
    }

    if (isCg && result.length) {
        const cgPurified = result.filter((item) => {
            if (!Array.isArray(item.tags)) return true;
            for (const tag of item.tags) {
                if (CG_EXCLUDE_TAGS.has(String(tag).toLowerCase())) {
                    return false;
                }
            }
            return true;
        });
        if (cgPurified.length > 0) result = cgPurified;
    }

    return result;
}

function sortPoolItems(items, { isScene = false, isCg = false } = {}) {
    if (!isScene && !isCg) {
        return [...items].sort(() => Math.random() - 0.5);
    }
    const boostList = isScene ? SCENE_BOOST_TAGS : CG_BOOST_TAGS;
    const boosted = [];
    const normal = [];
    for (const item of items) {
        const tags = Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : [];
        const hasBoostTag = tags.some((t) => boostList.some((bt) => t.includes(bt)));
        if (hasBoostTag) boosted.push(item);
        else normal.push(item);
    }
    boosted.sort(() => Math.random() - 0.5);
    normal.sort(() => Math.random() - 0.5);
    return [...boosted, ...normal];
}

export async function filterItemsWithMinLikes(items, options = {}) {
    const filtered = filterBlockedItems(items, options);
    const fc = options.filterConfig || getSettings();
    const minLikes = Number(fc.minLikes || 0);
    if (minLikes <= 0 || !filtered.length) {
        return filtered;
    }

    const needIds = filtered
        .filter((it) => it?.id && typeof it.likeCount !== 'number')
        .map((it) => String(it.id));

    if (needIds.length > 0) {
        try {
            const resp = await fetch(`${getApiBase()}/illusts/stats`, {
                method: 'POST',
                headers: {
                    ...getRequestHeaders(),
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ ids: needIds }),
            });
            const data = await resp.json();
            if (resp.ok && data?.ok && data.statsMap) {
                for (const it of filtered) {
                    const st = data.statsMap[String(it.id)];
                    if (st && typeof st.likeCount === 'number') {
                        it.likeCount = st.likeCount;
                        it.bookmarkCount = Number(st.bookmarkCount || 0);
                    }
                }
            }
        } catch {
            return filtered;
        }
    }

    return filtered.filter((it) => (typeof it.likeCount === 'number' ? it.likeCount > minLikes : true));
}

export async function togglePixivBookmark(illust, messageId = null) {
    if (!illust?.id) return null;
    const prevBookmarked = Boolean(illust.isBookmarked || illust.isLiked);
    const prevBookmarkId = illust.bookmarkId || '';
    const nextBookmarked = !prevBookmarked;
    const action = nextBookmarked ? 'add' : 'remove';

    try {
        const data = await fetchJsonSafe(`${getApiBase()}/illust/${encodeURIComponent(illust.id)}/bookmark`, {
            method: 'POST',
            headers: {
                ...getRequestHeaders(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                action,
                bookmarkId: prevBookmarkId,
            }),
        });

        illust.isBookmarked = Boolean(data.bookmarked);
        illust.isLiked = illust.isBookmarked;
        illust.bookmarkId = data.bookmarkId || '';

        if (messageId !== null && Number.isFinite(messageId)) {
            const ctx = window.SillyTavern?.getContext?.();
            const msg = ctx?.chat?.[messageId];
            if (msg?.extra?.pixiv_illust && String(msg.extra.pixiv_illust.id) === String(illust.id)) {
                msg.extra.pixiv_illust.isBookmarked = illust.isBookmarked;
                msg.extra.pixiv_illust.isLiked = illust.isBookmarked;
                msg.extra.pixiv_illust.bookmarkId = illust.bookmarkId;
                ctx.saveChatConditional?.();
            }
        }
        if (typeof toastr !== 'undefined') {
            toastr.success(illust.isBookmarked ? '已在 Pixiv 收藏 ♥' : '已取消 Pixiv 收藏');
        }
        return illust.isBookmarked;
    } catch (err) {
        if (typeof toastr !== 'undefined') {
            toastr.error(err?.message || 'Pixiv 收藏操作失败');
        }
        return null;
    }
}

export async function toggleFollowArtist(userId, action = 'add') {
    if (!userId) return null;
    try {
        const data = await fetchJsonSafe(`${getApiBase()}/user/${encodeURIComponent(userId)}/follow`, {
            method: 'POST',
            headers: {
                ...getRequestHeaders(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ action }),
        });
        if (typeof toastr !== 'undefined') {
            toastr.success(data.following ? '已关注画师' : '已取消关注画师');
        }
        return Boolean(data.following);
    } catch (err) {
        if (typeof toastr !== 'undefined') {
            toastr.error(err?.message || '关注画师操作失败');
        }
        return null;
    }
}

function buildJsonPostHeaders() {
    if (String(getSettings().proxyBaseUrl || '').trim()) {
        return { 'Content-Type': 'application/json' };
    }
    return {
        ...getRequestHeaders(),
        'Content-Type': 'application/json',
    };
}

export async function syncCookieToServer(showError = false) {
    const s = getSettings();
    if (!s.phpsessid) return false;
    try {
        const resp = await fetch(`${getApiBase()}/config`, {
            method: 'POST',
            headers: buildJsonPostHeaders(),
            body: JSON.stringify({ phpsessid: s.phpsessid }),
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }
        return true;
    } catch (err) {
        console.warn('[Pixiv-Companion] Failed to sync cookie:', err);
        if (showError && typeof toastr !== 'undefined') {
            toastr.error(`同步 Cookie 到代理失败：${err?.message || '请检查代理地址或跨域配置'}`);
        }
        return false;
    }
}

export async function refreshAccountStatus(showToast = false) {
    const box = document.getElementById('pixiv-account-status');
    if (box) box.innerHTML = '<span>正在拉取 Pixiv 账号状态...</span>';

    try {
        let resp;
        try {
            resp = await fetch(`${getApiBase()}/account`);
        } catch (netErr) {
            throw new Error(`无法连接本地代理服务（${netErr?.message || '请确认已启动独立代理或酒馆服务端插件'}）`);
        }
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }
        if (!data.isLogin) {
            if (box) {
                box.innerHTML = `<span>未登录（${escapeHtml(data.reason || '当前仅可搜全年龄作品')}）</span>`;
            }
            if (showToast && typeof toastr !== 'undefined') {
                toastr.info(data.reason || '当前未配置有效 Pixiv Cookie');
            }
            return;
        }

        const u = data.user;
        if (box) {
            const avatar = u.profileImg ? `<img class="pixiv-account-avatar" src="${escapeHtml(proxyImg(u.profileImg))}" alt="" />` : '';
            const badge = u.premium ? '<span class="pixiv-badge">Premium</span>' : '<span class="pixiv-badge">普通账号</span>';
            box.innerHTML = `
                <div class="pixiv-account-info">
                    ${avatar}
                    <span><b>${escapeHtml(u.name)}</b> (UID: ${escapeHtml(u.id)})</span>
                    ${badge}
                </div>
            `;
        }
        if (showToast && typeof toastr !== 'undefined') {
            toastr.success(`已拉取账号：${u.name}`);
        }
    } catch (err) {
        const msg = err?.message || '后端未连接';
        if (box) {
            box.innerHTML = `<span>状态拉取失败：${escapeHtml(msg)}</span>`;
        }
        if (showToast && typeof toastr !== 'undefined') {
            toastr.error(msg);
        }
    }
}

export async function checkBackendHealth() {
    try {
        const resp = await fetch(`${getApiBase()}/health`);
        const data = await resp.json();
        if (resp.ok && data?.ok) {
            const cookieTip = data.hasCookie ? '已持久化 Cookie' : '未配置 Cookie（仅限全年龄）';
            if (typeof toastr !== 'undefined') toastr.success(`后端代理正常（${cookieTip}）`);
        } else {
            throw new Error(`HTTP ${resp.status}`);
        }
    } catch (err) {
        if (typeof toastr !== 'undefined') {
            toastr.error(`后端代理不可用：${err?.message || '请确认已开启服务端插件并重启酒馆'}`);
        }
    }
}

export async function checkUsersHasIllusts(users) {
    if (!Array.isArray(users) || !users.length) return;
    try {
        const resp = await fetch(`${getApiBase()}/following/check-illusts`, {
            method: 'POST',
            headers: {
                ...getRequestHeaders(),
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ userIds: users.map((u) => u.userId).filter(Boolean) }),
        });
        const data = await resp.json();
        if (resp.ok && data?.ok && data.hasIllustsMap) {
            for (const u of users) {
                const uid = String(u.userId || '');
                if (Object.prototype.hasOwnProperty.call(data.hasIllustsMap, uid)) {
                    u.hasIllusts = Boolean(data.hasIllustsMap[uid]);
                }
            }
        }
    } catch {
        // ignore
    }
}

export async function ensureFollowedUserIdSet(forceRefresh = false) {
    if (!forceRefresh && runtimeFlags.cachedFollowedUserIds && runtimeFlags.cachedFollowedUserIds.size > 0) {
        return runtimeFlags.cachedFollowedUserIds;
    }
    const s = getSettings();
    const blockedSet = new Set(
        s.blockedUsers.map((u) => (typeof u === 'object' && u ? String(u.id) : String(u))),
    );
    const allUsers = [];
    for (const rest of ['show', 'hide']) {
        for (let page = 0; page < 5; page++) {
            const offset = page * 100;
            try {
                const resp = await fetch(`${getApiBase()}/following?offset=${offset}&limit=100&rest=${rest}`);
                const data = await resp.json();
                const users = resp.ok && data?.ok && Array.isArray(data.users) ? data.users : [];
                for (const u of users) {
                    const uid = u?.userId ? String(u.userId) : '';
                    if (!uid || blockedSet.has(uid)) continue;
                    allUsers.push(u);
                }
                if (users.length < 100) break;
            } catch {
                break;
            }
        }
    }
    if (s.hideNoIllustArtists && allUsers.length > 0) {
        await checkUsersHasIllusts(allUsers);
    }
    const ids = new Set();
    for (const u of allUsers) {
        if (s.hideNoIllustArtists && u.hasIllusts === false) continue;
        ids.add(String(u.userId));
    }
    runtimeFlags.cachedFollowedUserIds = ids;
    return ids;
}

export async function fetchPoolForTags(word, options = {}) {
    const s = getSettings();
    const isScene = Boolean(options.isScene && s.scenePurify);
    const isCg = Boolean(options.isCg);
    const activeMode = options.forceMode || (isCg && s.cgForceR18 ? 'r18' : s.mode);
    const searchMode = s.searchMode || 's_tag';
    const cacheKey = s.onlyBookmarks
        ? `only_bookmarks|${activeMode}|${s.aiFilter}|${s.hideManga ? 1 : 0}|${s.hideUgoira ? 1 : 0}|${isScene ? 1 : 0}|${isCg ? 1 : 0}`
        : (s.onlyDiscovery
            ? `only_discovery|${activeMode}|${s.aiFilter}|${s.hideManga ? 1 : 0}|${s.hideUgoira ? 1 : 0}|${isScene ? 1 : 0}|${isCg ? 1 : 0}`
            : (s.onlyFollowedArtists && s.onlyFollowedArtistsRandom
                ? `followed_random|${activeMode}|${s.aiFilter}|${s.hideManga ? 1 : 0}|${s.hideUgoira ? 1 : 0}|${isScene ? 1 : 0}|${isCg ? 1 : 0}`
                : `${word}|${activeMode}|${s.order}|${searchMode}|${s.qualityBoost ? s.qualityThreshold : '0'}|${s.aiFilter}|${s.hideManga ? 1 : 0}|${s.hideUgoira ? 1 : 0}|${s.onlyFollowedArtists ? 1 : 0}|${isScene ? 1 : 0}|${isCg ? 1 : 0}`));
    const cached = poolCache.get(cacheKey);
    if (cached && cached.items.length > 0) {
        return cached;
    }

    if (s.onlyBookmarks) {
        const resp = await fetch(`${getApiBase()}/bookmarks?tag=&mode=${encodeURIComponent(s.mode)}&p=1`);
        const data = await resp.json();
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }
        const page1Items = Array.isArray(data.items) ? data.items : [];
        const total = Number(data.total || page1Items.length);
        const totalPages = Math.max(1, Math.ceil(total / 24));
        const extraItems = [];

        if (totalPages > 1) {
            const candidatePages = [];
            for (let p = 2; p <= totalPages; p++) candidatePages.push(p);
            const pickedPages = candidatePages.sort(() => Math.random() - 0.5).slice(0, 2);
            const results = await Promise.allSettled(
                pickedPages.map(async (p) => {
                    const r = await fetch(`${getApiBase()}/bookmarks?tag=&mode=${encodeURIComponent(s.mode)}&p=${p}`);
                    const d = await r.json();
                    return r.ok && d?.ok && Array.isArray(d.items) ? d.items : [];
                }),
            );
            for (const res of results) {
                if (res.status === 'fulfilled') {
                    extraItems.push(...res.value);
                }
            }
        }

        const seen = new Set();
        const combined = [];
        for (const it of [...extraItems, ...page1Items]) {
            const id = it?.id ? String(it.id) : '';
            if (!id || seen.has(id)) continue;
            seen.add(id);
            combined.push(it);
        }
        const filtered = filterBlockedItems(combined);
        const shuffled = [...filtered].sort(() => Math.random() - 0.5);
        const entry = { items: shuffled, index: 0 };
        poolCache.set(cacheKey, entry);
        return entry;
    }

    if (s.onlyDiscovery) {
        const resp = await fetch(`${getApiBase()}/discovery?mode=${encodeURIComponent(s.mode)}&limit=48`);
        const data = await resp.json();
        if (!resp.ok || !data?.ok) {
            throw new Error(data?.error || `HTTP ${resp.status}`);
        }
        const filtered = filterBlockedItems(Array.isArray(data.items) ? data.items : []);
        const shuffled = [...filtered].sort(() => Math.random() - 0.5);
        const entry = { items: shuffled, index: 0 };
        poolCache.set(cacheKey, entry);
        return entry;
    }

    if (s.onlyFollowedArtists) {
        const followedIds = await ensureFollowedUserIdSet();
        if (followedIds.size === 0) {
            return { items: [], index: 0 };
        }
        let matched = [];

        if (s.onlyFollowedArtistsRandom) {
            const idArr = [...followedIds].sort(() => Math.random() - 0.5).slice(0, 6);
            const results = await Promise.allSettled(
                idArr.map(async (uid) => {
                    const aResp = await fetch(`${getApiBase()}/artist/${encodeURIComponent(uid)}/illusts?mode=${encodeURIComponent(s.mode)}&p=1`);
                    const aData = await aResp.json();
                    return aResp.ok && aData?.ok && Array.isArray(aData.items) ? aData.items : [];
                }),
            );
            for (const res of results) {
                if (res.status === 'fulfilled') {
                    matched.push(...filterBlockedItems(res.value));
                }
            }
            if (matched.length === 0) {
                try {
                    const latResp = await fetch(`${getApiBase()}/following/latest?mode=${encodeURIComponent(s.mode)}&p=1`);
                    const latData = await latResp.json();
                    if (latResp.ok && latData?.ok && Array.isArray(latData.items)) {
                        matched = filterBlockedItems(latData.items).filter(
                            (it) => it.userId && followedIds.has(String(it.userId)),
                        );
                    }
                } catch {
                    // ignore
                }
            }
            const seen = new Set();
            const deduped = [];
            for (const it of matched) {
                const id = it?.id ? String(it.id) : '';
                if (!id || seen.has(id)) continue;
                seen.add(id);
                deduped.push(it);
            }
            const shuffled = [...deduped].sort(() => Math.random() - 0.5);
            const entry = { items: shuffled, index: 0 };
            poolCache.set(cacheKey, entry);
            return entry;
        }

        try {
            const qs = new URLSearchParams({
                word,
                mode: s.mode,
                order: s.order,
                quality: s.qualityBoost ? '1' : '0',
                quality_tag: s.qualityThreshold || '1000users入り',
                p: '1',
            });
            const resp = await fetch(`${getApiBase()}/search?${qs.toString()}`);
            const data = await resp.json();
            if (resp.ok && data?.ok && Array.isArray(data.items)) {
                matched = filterBlockedItems(data.items).filter(
                    (it) => it.userId && followedIds.has(String(it.userId)),
                );
            }
        } catch {
            // fallback below
        }

        if (matched.length < 6) {
            try {
                const latResp = await fetch(`${getApiBase()}/following/latest?mode=${encodeURIComponent(s.mode)}&p=1`);
                const latData = await latResp.json();
                if (latResp.ok && latData?.ok && Array.isArray(latData.items)) {
                    const latFiltered = filterBlockedItems(latData.items).filter(
                        (it) => it.userId && followedIds.has(String(it.userId)),
                    );
                    const words = String(word || '').toLowerCase().split(/\s+/).filter(Boolean);
                    const seen = new Set(matched.map((it) => String(it.id)));
                    const tagMatched = [];
                    const restItems = [];
                    for (const it of latFiltered) {
                        if (seen.has(String(it.id))) continue;
                        const itemTags = (Array.isArray(it.tags) ? it.tags : []).map((t) => String(t).toLowerCase());
                        const hasOverlap = words.some((w) => itemTags.some((t) => t.includes(w) || w.includes(t)));
                        if (hasOverlap) tagMatched.push(it);
                        else restItems.push(it);
                    }
                    matched = [...matched, ...tagMatched, ...restItems];
                }
            } catch {
                // ignore
            }
        }

        if (matched.length === 0) {
            const idArr = [...followedIds].sort(() => Math.random() - 0.5).slice(0, 4);
            for (const uid of idArr) {
                try {
                    const aResp = await fetch(`${getApiBase()}/artist/${encodeURIComponent(uid)}/illusts?mode=${encodeURIComponent(s.mode)}&p=1`);
                    const aData = await aResp.json();
                    if (aResp.ok && aData?.ok && Array.isArray(aData.items)) {
                        matched.push(...filterBlockedItems(aData.items));
                    }
                } catch {
                    // ignore
                }
            }
        }

        const shuffled = [...matched].sort(() => Math.random() - 0.5);
        const entry = { items: shuffled, index: 0 };
        poolCache.set(cacheKey, entry);
        return entry;
    }

    let queryWord = word;
    if (isScene && searchMode !== 's_tag_full') {
        const hasSceneToken = /(風景|背景|誰もいない|夜景|自然)/.test(queryWord);
        const hasExclude = /-1girl|-1boy|-女の子/.test(queryWord);
        if (!hasSceneToken) queryWord = `${queryWord} 風景`;
        if (!hasExclude) queryWord = `${queryWord} -1girl -1boy -女の子 -男の子`;
    } else if (isCg && searchMode !== 's_tag_full') {
        const hasCgExclude = /-立ち絵|-落書き|-漫画|-4コマ/.test(queryWord);
        if (!hasCgExclude) queryWord = `${queryWord} -立ち絵 -落書き -漫画 -4コマ`;
    }

    const qs = new URLSearchParams({
        word: queryWord,
        mode: activeMode,
        order: s.order,
        s_mode: searchMode,
        quality: s.qualityBoost ? '1' : '0',
        quality_tag: s.qualityThreshold || '1000users入り',
        p: '1',
    });
    const resp = await fetch(`${getApiBase()}/search?${qs.toString()}`);
    const data = await resp.json();
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
    }

    const filtered = filterBlockedItems(Array.isArray(data.items) ? data.items : [], { isScene, isCg });
    const shuffled = sortPoolItems(filtered, { isScene, isCg });
    const entry = { items: shuffled, index: 0 };
    poolCache.set(cacheKey, entry);
    return entry;
}

export async function fetchIllustDetail(id, fallbackThumb = '') {
    try {
        const resp = await fetch(`${getApiBase()}/illust/${encodeURIComponent(id)}`);
        const data = await resp.json();
        if (resp.ok && data?.ok && data.illust) {
            return data.illust;
        }
    } catch {
        // fallback below
    }
    return {
        id,
        title: `Pixiv #${id}`,
        userName: '',
        userId: '',
        pageCount: 1,
        urls: { regular: fallbackThumb, small: fallbackThumb, thumb: fallbackThumb },
    };
}

export async function fetchIllustPages(id) {
    const resp = await fetch(`${getApiBase()}/illust/${encodeURIComponent(id)}/pages`);
    const data = await resp.json();
    if (resp.ok && data?.ok && Array.isArray(data.pages)) {
        return data.pages;
    }
    return [];
}

export async function fetchBookmarkTagsFromServer(forceReload = false) {
    const s = getSettings();
    if (!forceReload) {
        if (galleryState.bookmarkTags.length > 0) {
            return { tags: galleryState.bookmarkTags, source: 'cache' };
        }
        if (Array.isArray(s.savedBookmarkTags) && s.savedBookmarkTags.length > 0) {
            galleryState.bookmarkTags = [...s.savedBookmarkTags];
            return { tags: galleryState.bookmarkTags, source: 'cache' };
        }
    }
    const resp = await fetch(`${getApiBase()}/bookmark/tags`);
    const data = await resp.json();
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}（若刚更新插件请先重启酒馆服务端）`);
    }
    galleryState.bookmarkTags = Array.isArray(data.tags) ? data.tags : [];
    s.savedBookmarkTags = [...galleryState.bookmarkTags];
    saveSettingsDebounced();
    return {
        tags: galleryState.bookmarkTags,
        source: data.source || 'tags',
    };
}
