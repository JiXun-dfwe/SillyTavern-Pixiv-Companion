import {
    feedIllustToChat,
    saveIllustToCharacterGallery,
    startUgoiraPlayer,
} from './actions.js';
import {
    fetchIllustDetail,
    fetchIllustPages,
    fetchPoolForTags,
    filterItemsWithMinLikes,
    togglePixivBookmark,
} from './api.js';
import { openLightbox } from './lightbox.js';
import {
    escapeHtml,
    extractLastPicTags,
    getCharacterPrefixTags,
    getMessageElement,
    getSettings,
    hideRawPicTagInDom,
    messageHistoryMap,
    messageIllustMap,
    normalizeSearchWord,
    proxyImg,
} from './state.js';

let handlers = {
    syncFollowTabWord: null,
    simulateAiMessage: null,
};

export function registerCardHandlers(nextHandlers = {}) {
    handlers = { ...handlers, ...nextHandlers };
}

function ensureCardContainer(mesEl, messageId) {
    const block = mesEl?.querySelector('.mes_block');
    if (!block) return null;
    let card = block.querySelector(`.pixiv-auto-card[data-mesid="${messageId}"]`);
    if (!card) {
        card = document.createElement('div');
        card.className = 'pixiv-auto-card';
        if (!getSettings().defaultExpandCard) {
            card.classList.add('is-collapsed');
        }
        card.dataset.mesid = String(messageId);
        block.appendChild(card);
    }
    return card;
}

function renderCardLoading(card, word) {
    if (card.dataset.userExpanded === '1' || (card.dataset.userExpanded !== '0' && getSettings().defaultExpandCard)) {
        card.classList.remove('is-collapsed');
    } else {
        card.classList.add('is-collapsed');
    }
    card.innerHTML = `
        <div class="pixiv-auto-collapsed-bar">
            <span class="pixiv-auto-tags">🏷️ ${escapeHtml(word)}</span>
            <button type="button" class="pixiv-auto-btn" data-action="hide">展开</button>
        </div>
        <div class="pixiv-auto-status">正在从 Pixiv 匹配插画...</div>
    `;
    bindCardActions(card, null);
}

function renderCardError(card, word, errorMsg) {
    card.innerHTML = `
        <div class="pixiv-auto-collapsed-bar">
            <span class="pixiv-auto-tags">🏷️ ${escapeHtml(word)}</span>
            <button type="button" class="pixiv-auto-btn" data-action="reroll">重试</button>
            <button type="button" class="pixiv-auto-btn" data-action="hide">展开</button>
        </div>
        <div class="pixiv-auto-status">
            <span>${escapeHtml(errorMsg)}</span>
            <span style="margin-left:8px;">
                <button type="button" class="pixiv-mini-btn" data-action="reroll">重试</button>
                <button type="button" class="pixiv-mini-btn" data-action="hide">收起</button>
            </span>
        </div>
    `;
    bindCardActions(card, null);
}

function renderCardDeferredCollapsed(card, label) {
    card.dataset.deferred = '1';
    card.classList.add('is-collapsed');
    card.innerHTML = `
        <div class="pixiv-auto-collapsed-bar" data-action="hide" title="点击加载并展开图片">
            <span class="pixiv-auto-tags"><i class="fa-regular fa-image" style="margin-right:5px;opacity:0.75;"></i>${escapeHtml(label || '历史配图（点击加载）')}</span>
        </div>
    `;
    bindCardActions(card, null);
}

function fitImageToPixels(imgEl) {
    if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return;
    const nw = imgEl.naturalWidth;
    const nh = imgEl.naturalHeight;
    const maxW = Math.min(window.innerWidth * 0.82, 540);
    const maxH = Math.min(window.innerHeight * 0.68, 560);
    const scale = Math.min(1, maxW / nw, maxH / nh);
    const targetW = Math.max(140, Math.round(nw * scale));
    const targetH = Math.round((nh * targetW) / nw);
    imgEl.style.width = `${targetW}px`;
    imgEl.style.height = `${targetH}px`;
}

export function renderCardIllust(card, word, illust) {
    delete card.dataset.deferred;
    const prevImg = card.querySelector('.pixiv-auto-media img');
    prevImg?._ugoiraCleanup?.();

    const s = getSettings();
    if (card.dataset.userExpanded === '1') {
        card.classList.remove('is-collapsed');
    } else if (card.dataset.userExpanded === '0') {
        card.classList.add('is-collapsed');
    } else if (typeof illust?.isCollapsed === 'boolean') {
        card.classList.toggle('is-collapsed', illust.isCollapsed);
        card.dataset.userExpanded = illust.isCollapsed ? '0' : '1';
    } else {
        card.classList.toggle('is-collapsed', !s.defaultExpandCard);
    }
    const mesId = Number(card.dataset.mesid);
    const hist = messageHistoryMap.get(mesId);
    const canGoPrev = Boolean(hist && hist.index > 0);
    const rawImgUrl = illust.urls?.small || illust.urls?.regular || illust.urls?.thumb || '';
    const imgSrc = proxyImg(rawImgUrl);
    const blurClass = s.blurMask ? 'is-blurred' : '';
    const pageCount = Number(illust.pageCount || 1);
    const savedPage = Math.max(0, Math.min(pageCount - 1, Number(illust.currentPage || 0)));
    const likedActive = Boolean(illust.isBookmarked || illust.isLiked);
    const metaText = [illust.title, illust.userName ? `by ${illust.userName}` : ''].filter(Boolean).join(' · ');
    const isUgoira = Number(illust.illustType) === 2;

    const pageNavHtml = pageCount > 1
        ? `<div class="pixiv-page-nav" style="pointer-events:none;"><span class="pixiv-page-num">${savedPage + 1} / ${pageCount}</span></div>`
        : '';
    const ugoiraBtnHtml = isUgoira
        ? `<button type="button" class="pixiv-ugoira-toggle is-hidden" data-action="toggle-ugoira" title="暂停动图"><i class="fa-solid fa-pause"></i></button>`
        : '';
    const actionsExpanded = card.dataset.actionsExpanded === '1'
        ? true
        : (card.dataset.actionsExpanded === '0' ? false : Boolean(s.defaultExpandActions));

    card.innerHTML = `
        <div class="pixiv-auto-collapsed-bar" data-action="hide" title="点击展开图片">
            <span class="pixiv-auto-tags"><i class="fa-regular fa-image" style="margin-right:5px;opacity:0.75;"></i>${escapeHtml(metaText || word)}</span>
        </div>
        <div class="pixiv-auto-media ${blurClass}">
            <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(illust.title)}" loading="lazy" />
            <span class="pixiv-auto-blur-tip">点击查看图片</span>
            ${ugoiraBtnHtml}
            ${pageNavHtml}
        </div>
        <div class="pixiv-auto-caption">
            <span class="pixiv-auto-caption-meta" title="${escapeHtml(metaText)}">${escapeHtml(metaText || word)}</span>
            <div class="pixiv-auto-caption-actions">
                <button type="button" class="pixiv-mini-btn ${actionsExpanded ? 'is-active' : ''}" data-action="toggle-actions" title="展开/收起更多按钮"><i class="fa-solid fa-ellipsis"></i></button>
                <button type="button" class="pixiv-mini-btn ${likedActive ? 'is-fav' : ''}" data-action="like" title="Pixiv 红心收藏"><i class="${likedActive ? 'fa-solid' : 'fa-regular'} fa-heart"></i></button>
                <button type="button" class="pixiv-mini-btn" data-action="hide" title="收起"><i class="fa-solid fa-chevron-up"></i></button>
            </div>
        </div>
        <div class="pixiv-card-more-bar ${actionsExpanded ? '' : 'is-hidden'}">
            <button type="button" class="pixiv-auto-btn" data-action="prev-group" title="上一组作品" ${!canGoPrev ? 'disabled' : ''}>上一组</button>
            <button type="button" class="pixiv-mini-btn" data-action="prev-illust" title="上一张" ${!canGoPrev && savedPage <= 0 ? 'disabled' : ''}><i class="fa-solid fa-chevron-left"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="reroll" title="下一张"><i class="fa-solid fa-chevron-right"></i></button>
            <button type="button" class="pixiv-auto-btn" data-action="next-group" title="下一组作品">下一组</button>
            <button type="button" class="pixiv-auto-btn" data-action="feed" title="将当前图片附加到聊天输入框">喂图</button>
            <button type="button" class="pixiv-auto-btn" data-action="save-gallery" title="保存当前图片到角色图库">存图库</button>
            <button type="button" class="pixiv-mini-btn" data-action="edit-tags" title="修改搜图 Tag"><i class="fa-solid fa-tags"></i></button>
        </div>
        <div class="pixiv-card-tag-editor is-hidden">
            <input type="text" class="text_pole" value="${escapeHtml(word)}" placeholder="输入搜图 Tag（空格或逗号分隔）" />
            <button type="button" class="pixiv-auto-btn" data-action="apply-tags">搜索</button>
            <button type="button" class="pixiv-auto-btn" data-action="cancel-tags">取消</button>
        </div>
    `;

    const imgEl = card.querySelector('.pixiv-auto-media img');
    const ugoiraBtn = card.querySelector('[data-action="toggle-ugoira"]');
    if (imgEl) {
        if (imgEl.complete && imgEl.naturalWidth) {
            fitImageToPixels(imgEl);
        } else {
            imgEl.addEventListener('load', () => fitImageToPixels(imgEl), { once: true });
        }
        imgEl.addEventListener('error', () => {
            const retries = Number(card.dataset.errRetry || 0);
            if (retries < 2) {
                card.dataset.errRetry = String(retries + 1);
                loadIllustForMessage(Number(card.dataset.mesid), true);
            }
        }, { once: true });
        if (isUgoira) {
            startUgoiraPlayer(imgEl, illust.id, ugoiraBtn);
        }
    }

    bindCardActions(card, illust);
}

function bindCardActions(card, illust) {
    const mesId = Number(card.dataset.mesid);

    card.querySelectorAll('[data-action="hide"]').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (card.dataset.deferred === '1') {
                delete card.dataset.deferred;
                card.dataset.userExpanded = '1';
                card.classList.remove('is-collapsed');
                const ctx = window.SillyTavern?.getContext?.();
                const msg = ctx?.chat?.[mesId];
                if (msg?.extra?.pixiv_illust) {
                    msg.extra.pixiv_illust.isCollapsed = false;
                    ctx.saveChatConditional?.();
                }
                loadIllustForMessage(mesId, false);
                return;
            }
            card.classList.toggle('is-collapsed');
            const isCollapsed = card.classList.contains('is-collapsed');
            card.dataset.userExpanded = isCollapsed ? '0' : '1';
            if (illust) {
                illust.isCollapsed = isCollapsed;
            }
            const ctx = window.SillyTavern?.getContext?.();
            const msg = ctx?.chat?.[mesId];
            if (msg?.extra?.pixiv_illust) {
                msg.extra.pixiv_illust.isCollapsed = isCollapsed;
                ctx.saveChatConditional?.();
            }
            const cardImg = card.querySelector('.pixiv-auto-media img');
            cardImg?._ugoiraController?.resumeIfReady?.();
        });
    });

    card.querySelector('[data-action="toggle-ugoira"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const cardImg = card.querySelector('.pixiv-auto-media img');
        cardImg?._ugoiraController?.toggle?.();
    });

    card.querySelector('[data-action="toggle-actions"]')?.addEventListener('click', (e) => {
        const moreBar = card.querySelector('.pixiv-card-more-bar');
        if (!moreBar) return;
        const nextExpanded = moreBar.classList.contains('is-hidden');
        moreBar.classList.toggle('is-hidden', !nextExpanded);
        e.currentTarget.classList.toggle('is-active', nextExpanded);
        card.dataset.actionsExpanded = nextExpanded ? '1' : '0';
    });

    card.querySelector('[data-action="prev-group"]')?.addEventListener('click', () => {
        stepMessageHistory(mesId, -1);
    });

    card.querySelector('[data-action="next-group"]')?.addEventListener('click', () => {
        loadIllustForMessage(mesId, true);
    });

    card.querySelector('[data-action="feed"]')?.addEventListener('click', async () => {
        if (!illust) return;
        if (pageCount > 1 && currentPage > 0 && !pagesData) {
            pagesData = await fetchIllustPages(illust.id).catch(() => null);
        }
        const targetUrl = pagesData?.length
            ? (pagesData[currentPage]?.regular || pagesData[currentPage]?.small)
            : '';
        await feedIllustToChat(illust, targetUrl);
    });

    card.querySelector('[data-action="save-gallery"]')?.addEventListener('click', async () => {
        if (!illust) return;
        if (pageCount > 1 && currentPage > 0 && !pagesData) {
            pagesData = await fetchIllustPages(illust.id).catch(() => null);
        }
        await saveIllustToCharacterGallery(illust, '', currentPage, pagesData || []);
    });

    card.querySelectorAll('[data-action="reroll"]').forEach((btn) => {
        btn.addEventListener('click', async () => {
            if (switchPageFn && await switchPageFn(1, true)) {
                return;
            }
            loadIllustForMessage(mesId, true);
        });
    });

    card.querySelector('[data-action="prev-illust"]')?.addEventListener('click', async () => {
        if (switchPageFn && await switchPageFn(-1, true)) {
            return;
        }
        stepMessageHistory(mesId, -1);
    });

    const editorEl = card.querySelector('.pixiv-card-tag-editor');
    const editorInput = editorEl?.querySelector('input');
    card.querySelector('[data-action="edit-tags"]')?.addEventListener('click', () => {
        if (!editorEl) return;
        editorEl.classList.toggle('is-hidden');
        if (!editorEl.classList.contains('is-hidden')) {
            editorInput?.focus();
            editorInput?.select();
        }
    });

    const submitCustomTags = () => {
        const val = editorInput?.value.trim() || '';
        if (!val) return;
        editorEl?.classList.add('is-hidden');
        loadIllustForMessage(mesId, true, val);
    };

    card.querySelector('[data-action="apply-tags"]')?.addEventListener('click', submitCustomTags);
    card.querySelector('[data-action="cancel-tags"]')?.addEventListener('click', () => {
        editorEl?.classList.add('is-hidden');
    });
    editorInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submitCustomTags();
        } else if (e.key === 'Escape') {
            editorEl?.classList.add('is-hidden');
        }
    });

    const likeBtn = card.querySelector('[data-action="like"]');
    likeBtn?.addEventListener('click', async () => {
        if (!illust) return;
        const result = await togglePixivBookmark(illust, mesId);
        if (result !== null) {
            likeBtn.classList.toggle('is-fav', result);
            likeBtn.innerHTML = `<i class="${result ? 'fa-solid' : 'fa-regular'} fa-heart"></i>`;
        }
        likeBtn.blur();
    });

    const media = card.querySelector('.pixiv-auto-media');
    const imgEl = media?.querySelector('img');
    const pageCount = Number(illust?.pageCount || 1);
    let currentPage = Math.max(0, Math.min(pageCount - 1, Number(illust?.currentPage || 0)));
    let pagesData = null;

    if (illust && pageCount > 1 && currentPage > 0 && imgEl) {
        fetchIllustPages(illust.id).then((pages) => {
            if (!Array.isArray(pages) || !pages.length || !imgEl.isConnected) return;
            pagesData = pages;
            const target = pages[currentPage] || pages[0];
            const targetUrl = target?.small || target?.regular;
            if (targetUrl) {
                imgEl.addEventListener('load', () => fitImageToPixels(imgEl), { once: true });
                imgEl.src = proxyImg(targetUrl);
            }
            if (pages.length > 1) {
                const nextP = pages[(currentPage + 1) % pages.length];
                const nextUrl = nextP?.small || nextP?.regular;
                if (nextUrl) {
                    const pre = new Image();
                    pre.src = proxyImg(nextUrl);
                }
            }
        }).catch(() => {});
    }

    let switchPageFn = null;
    card._syncPageFromLightbox = null;
    if (illust && Number(illust.pageCount || 1) > 1) {
        const pageNumEl = card.querySelector('.pixiv-page-num');
        const applyPageToCard = (targetPage, totalPagesCount) => {
            currentPage = targetPage;
            const nextUrl = pagesData?.[currentPage]?.small || pagesData?.[currentPage]?.regular;
            if (nextUrl && imgEl) {
                imgEl.addEventListener('load', () => fitImageToPixels(imgEl), { once: true });
                imgEl.src = proxyImg(nextUrl);
            }
            if (pagesData && pagesData.length > 1) {
                const prePage = pagesData[(currentPage + 1) % pagesData.length];
                const preUrl = prePage?.small || prePage?.regular;
                if (preUrl) {
                    const pre = new Image();
                    pre.src = proxyImg(preUrl);
                }
            }
            if (pageNumEl && totalPagesCount > 0) {
                pageNumEl.textContent = `${currentPage + 1} / ${totalPagesCount}`;
            }
            const prevBtn = card.querySelector('[data-action="prev-illust"]');
            if (prevBtn) {
                const histNow = messageHistoryMap.get(mesId);
                prevBtn.disabled = !(histNow && histNow.index > 0) && currentPage <= 0;
            }
        };

        card._syncPageFromLightbox = (targetPage, lbPages) => {
            if (Array.isArray(lbPages) && lbPages.length) {
                pagesData = lbPages;
            }
            const total = pagesData?.length || Number(illust.pageCount || 1);
            const clamped = Math.max(0, Math.min(total - 1, Number(targetPage) || 0));
            illust.currentPage = clamped;
            applyPageToCard(clamped, total);
        };

        switchPageFn = async (delta, stopAtEdge = false) => {
            if (!pagesData) {
                pagesData = await fetchIllustPages(illust.id);
            }
            if (!pagesData.length) return false;
            const next = currentPage + delta;
            if (stopAtEdge && (next < 0 || next >= pagesData.length)) {
                return false;
            }
            const nextPage = (next + pagesData.length) % pagesData.length;
            applyPageToCard(nextPage, pagesData.length);
            if (illust) {
                illust.currentPage = currentPage;
                const ctx = window.SillyTavern?.getContext?.();
                const msg = ctx?.chat?.[mesId];
                if (msg?.extra?.pixiv_illust && String(msg.extra.pixiv_illust.id) === String(illust.id)) {
                    msg.extra.pixiv_illust.currentPage = currentPage;
                    ctx.saveChatConditional?.();
                }
            }
            return true;
        };
    }

    imgEl?.addEventListener('click', () => {
        if (media.classList.contains('is-blurred')) {
            media.classList.remove('is-blurred');
            return;
        }
        if (!illust) return;
        openLightbox(illust, null, -1, currentPage, pagesData, mesId);
    });

    if (media && illust) {
        let touchStartX = 0;
        let touchStartY = 0;
        media.addEventListener('touchstart', (e) => {
            touchStartX = e.touches?.[0]?.clientX || 0;
            touchStartY = e.touches?.[0]?.clientY || 0;
        }, { passive: true });
        media.addEventListener('touchend', async (e) => {
            if (media.classList.contains('is-blurred')) return;
            const endX = e.changedTouches?.[0]?.clientX || 0;
            const endY = e.changedTouches?.[0]?.clientY || 0;
            const dx = endX - touchStartX;
            const dy = endY - touchStartY;
            if (Math.abs(dx) <= 45 || Math.abs(dx) <= Math.abs(dy)) return;
            const delta = dx < 0 ? 1 : -1;
            if (switchPageFn && await switchPageFn(delta, true)) {
                return;
            }
            if (delta > 0) {
                loadIllustForMessage(mesId, true);
            } else {
                stepMessageHistory(mesId, -1);
            }
        }, { passive: true });
    }
}

export function persistIllustToMessage(ctx, messageId, word, detail, customWord = '') {
    const message = ctx?.chat?.[messageId];
    if (!message) return;
    if (!message.extra) message.extra = {};
    const persistedCollapsed = typeof detail.isCollapsed === 'boolean'
        ? detail.isCollapsed
        : (typeof message.extra.pixiv_illust?.isCollapsed === 'boolean' ? message.extra.pixiv_illust.isCollapsed : undefined);
    message.extra.pixiv_illust = {
        word,
        customWord: customWord || '',
        id: detail.id,
        title: detail.title,
        userName: detail.userName,
        userId: detail.userId,
        illustType: Number(detail.illustType || 0),
        pageCount: detail.pageCount || 1,
        currentPage: Number(detail.currentPage || 0),
        tags: Array.isArray(detail.tags) ? detail.tags.slice(0, 20) : [],
        urls: detail.urls,
        isLiked: Boolean(detail.isBookmarked || detail.isLiked),
        isBookmarked: Boolean(detail.isBookmarked || detail.isLiked),
        bookmarkId: detail.bookmarkId || '',
        ...(typeof persistedCollapsed === 'boolean' ? { isCollapsed: persistedCollapsed } : {}),
    };
    if (typeof ctx.saveChat === 'function') {
        ctx.saveChat();
    } else {
        ctx.saveChatConditional?.();
    }
}

export function pushMessageHistory(messageId, word, illust) {
    if (!Number.isFinite(messageId) || !illust?.id) return;
    let entry = messageHistoryMap.get(messageId);
    if (!entry) {
        entry = { items: [], index: -1 };
        messageHistoryMap.set(messageId, entry);
    }
    const current = entry.items[entry.index];
    if (current && String(current.illust?.id) === String(illust.id) && current.word === word) {
        return;
    }
    if (entry.index >= 0 && entry.index < entry.items.length - 1) {
        entry.items = entry.items.slice(0, entry.index + 1);
    }
    entry.items.push({ word, illust });
    if (entry.items.length > 20) {
        entry.items.shift();
    }
    entry.index = entry.items.length - 1;
}

export function stepMessageHistory(messageId, delta) {
    const entry = messageHistoryMap.get(messageId);
    if (!entry || !entry.items.length) return;
    const nextIdx = entry.index + delta;
    if (nextIdx < 0 || nextIdx >= entry.items.length) return;

    entry.index = nextIdx;
    const target = entry.items[nextIdx];
    const ctx = window.SillyTavern?.getContext?.();
    const mesEl = getMessageElement(messageId);
    const card = mesEl ? ensureCardContainer(mesEl, messageId) : null;
    if (!card || !target) return;

    messageIllustMap.set(messageId, { word: target.word, illust: target.illust });
    const prevSaved = ctx?.chat?.[messageId]?.extra?.pixiv_illust;
    persistIllustToMessage(ctx, messageId, target.word, target.illust, prevSaved?.customWord || '');
    renderCardIllust(card, target.word, target.illust);
}

export function getUsedIllustIdsInChat(excludeMessageId = -1) {
    const used = new Set();
    const ctx = window.SillyTavern?.getContext?.();
    if (Array.isArray(ctx?.chat)) {
        for (let i = 0; i < ctx.chat.length; i++) {
            if (i === excludeMessageId) continue;
            const id = ctx.chat[i]?.extra?.pixiv_illust?.id;
            if (id) used.add(String(id));
        }
    }
    const hist = messageHistoryMap.get(excludeMessageId);
    if (hist?.items?.length) {
        for (const item of hist.items) {
            if (item?.illust?.id) used.add(String(item.illust.id));
        }
    }
    return used;
}

export function restoreAllMessagesInChat() {
    const s = getSettings();
    if (!s.enabled) return;
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx || !Array.isArray(ctx.chat)) return;

    const maxRecent = Number(s.maxRecentRenderFloors || 0);
    let renderedCount = 0;

    for (let i = ctx.chat.length - 1; i >= 0; i--) {
        const msg = ctx.chat[i];
        if (!msg || msg.is_user) continue;
        const saved = msg.extra?.pixiv_illust;
        const rawTags = extractLastPicTags(msg.mes);
        const isTaglessAutoMode = s.onlyBookmarks || s.onlyDiscovery || (s.onlyFollowedArtists && s.onlyFollowedArtistsRandom);
        const shouldHaveCard = Boolean(saved || rawTags || ((s.manualTagMode || isTaglessAutoMode) && i === ctx.chat.length - 1));
        if (!shouldHaveCard) continue;

        renderedCount++;
        if (maxRecent > 0 && renderedCount > maxRecent) {
            const mesEl = getMessageElement(i);
            if (!mesEl) continue;
            hideRawPicTagInDom(mesEl);
            const card = ensureCardContainer(mesEl, i);
            if (!card) continue;
            const label = saved
                ? [saved.title, saved.userName ? `by ${saved.userName}` : ''].filter(Boolean).join(' · ')
                : (normalizeSearchWord(rawTags) || '历史配图');
            renderCardDeferredCollapsed(card, `${label}（已折叠，点击加载）`);
        } else {
            const mesEl = getMessageElement(i);
            const existingCard = mesEl?.querySelector(`.pixiv-auto-card[data-mesid="${i}"]`);
            if (existingCard?.dataset?.deferred === '1') {
                delete existingCard.dataset.deferred;
                existingCard.classList.remove('is-collapsed');
            }
            loadIllustForMessage(i, false);
        }
    }
}

export async function loadIllustForMessage(messageId, forceNext = false, customWord = null) {
    const s = getSettings();
    if (!s.enabled) return;

    const ctx = window.SillyTavern?.getContext?.();
    const message = ctx?.chat?.[messageId];
    if (!message || message.is_user || message.is_system) return;

    const savedIllust = message.extra?.pixiv_illust;
    const rawTags = extractLastPicTags(message.mes);
    const isTaglessMode = s.onlyBookmarks || s.onlyDiscovery || (s.onlyFollowedArtists && s.onlyFollowedArtistsRandom);
    if (!rawTags && !savedIllust && customWord === null && !s.manualTagMode && !isTaglessMode) return;

    const mesEl = getMessageElement(messageId);
    if (!mesEl) return;

    hideRawPicTagInDom(mesEl);

    let word = '';
    let activeCustomWord = '';
    if (customWord !== null) {
        word = normalizeSearchWord(customWord);
        activeCustomWord = word;
    } else if (savedIllust?.customWord) {
        word = savedIllust.customWord;
        activeCustomWord = savedIllust.customWord;
    } else if (s.manualTagMode) {
        word = normalizeSearchWord(s.manualTags) || normalizeSearchWord(getCharacterPrefixTags());
    } else {
        const charPrefix = getCharacterPrefixTags();
        const combinedTags = charPrefix ? `${charPrefix},${rawTags}` : rawTags;
        word = normalizeSearchWord(combinedTags);
        if (!word && isTaglessMode) {
            word = s.onlyBookmarks ? '收藏随机' : (s.onlyDiscovery ? '发现页随机' : '关注画师随机');
        }
    }
    if (!word) {
        if (s.manualTagMode) {
            const card = ensureCardContainer(mesEl, messageId);
            if (card) renderCardError(card, '手动 Tag', '手动 Tag 模式已开启，请先在扩展面板填写搜图 Tag');
        }
        return;
    }
    handlers.syncFollowTabWord?.(word);

    const card = ensureCardContainer(mesEl, messageId);
    if (!card) return;

    if (!forceNext && customWord === null && savedIllust && savedIllust.id) {
        const displayWord = savedIllust.word || word;
        pushMessageHistory(messageId, displayWord, savedIllust);
        renderCardIllust(card, displayWord, savedIllust);
        return;
    }

    const existing = messageIllustMap.get(messageId);
    const prevIllust = savedIllust || existing?.illust || null;
    if (!forceNext && existing && existing.word === word && existing.illust) {
        pushMessageHistory(messageId, word, existing.illust);
        renderCardIllust(card, word, existing.illust);
        return;
    }

    if (!forceNext || !prevIllust) {
        renderCardLoading(card, word);
    }

    try {
        const pool = await fetchPoolForTags(word);
        if (!pool.items.length) {
            if (forceNext && prevIllust) {
                renderCardIllust(card, word, prevIllust);
                if (typeof toastr !== 'undefined') toastr.info('当前标签暂无更多匹配插画，已保留原图');
                return;
            }
            renderCardError(card, word, '未找到匹配插画（可尝试减少或改用日文 Tag）');
            return;
        }

        const usedIds = getUsedIllustIdsInChat(messageId);
        const startIdx = forceNext ? (pool.index + 1) % pool.items.length : pool.index % pool.items.length;
        const minLikes = Number(s.minLikes || 0);
        const orderedIndices = [];
        for (let offset = 0; offset < pool.items.length; offset++) {
            const idx = (startIdx + offset) % pool.items.length;
            if (!usedIds.has(String(pool.items[idx].id))) orderedIndices.push(idx);
        }
        for (let offset = 0; offset < pool.items.length; offset++) {
            const idx = (startIdx + offset) % pool.items.length;
            if (usedIds.has(String(pool.items[idx].id))) orderedIndices.push(idx);
        }

        let detail = null;
        let chosenIdx = -1;
        if (minLikes > 0) {
            const candidateIndices = [];
            for (let i = 0; i < orderedIndices.length && candidateIndices.length < 12; i++) {
                const idx = orderedIndices[i];
                const cand = pool.items[idx];
                if (typeof cand.likeCount === 'number' && cand.likeCount <= minLikes) {
                    continue;
                }
                candidateIndices.push(idx);
            }
            const candidates = candidateIndices.map((idx) => pool.items[idx]);
            if (candidates.length > 0) {
                await filterItemsWithMinLikes(candidates);
                for (let i = 0; i < candidateIndices.length; i++) {
                    const idx = candidateIndices[i];
                    const cand = pool.items[idx];
                    if (typeof cand.likeCount === 'number' && cand.likeCount > minLikes) {
                        chosenIdx = idx;
                        detail = await fetchIllustDetail(cand.id, cand.thumb);
                        break;
                    }
                }
            }
            if (!detail) {
                if (forceNext && prevIllust) {
                    renderCardIllust(card, word, prevIllust);
                    if (typeof toastr !== 'undefined') toastr.info(`未找到点赞数大于 ${minLikes} 的插画，已保留原图`);
                    return;
                }
                renderCardError(card, word, `未找到点赞数大于 ${minLikes} 的插画（可尝试降低点赞门槛）`);
                return;
            }
        } else {
            chosenIdx = orderedIndices[0] ?? startIdx;
            const picked = pool.items[chosenIdx];
            detail = await fetchIllustDetail(picked.id, picked.thumb);
        }
        pool.index = chosenIdx;

        pushMessageHistory(messageId, word, detail);
        messageIllustMap.set(messageId, { word, illust: detail });
        persistIllustToMessage(ctx, messageId, word, detail, activeCustomWord);
        renderCardIllust(card, word, detail);

        const nextCandidateIdx = orderedIndices.find((idx) => idx !== chosenIdx);
        const nextCand = nextCandidateIdx !== undefined ? pool.items[nextCandidateIdx] : null;
        if (nextCand?.thumb) {
            const pre = new Image();
            pre.src = proxyImg(nextCand.thumb);
        }
    } catch (err) {
        if (forceNext && prevIllust) {
            renderCardIllust(card, word, prevIllust);
            if (typeof toastr !== 'undefined') toastr.error(`换图失败（${err?.message || '网络异常'}），已保留原图`);
            return;
        }
        renderCardError(card, word, `搜图失败：${err?.message || '请检查服务端插件是否启用'}`);
    }
}

export async function attachIllustToLastAiMessage(item) {
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx || !Array.isArray(ctx.chat)) {
        if (typeof toastr !== 'undefined') toastr.error('当前未进入聊天页面');
        return;
    }

    const tags = (item.tags || []).slice(0, 3).join(',') || item.title || 'イラスト';
    let targetMesId = -1;
    for (let i = ctx.chat.length - 1; i >= 0; i--) {
        if (ctx.chat[i] && !ctx.chat[i].is_user) {
            targetMesId = i;
            break;
        }
    }

    if (targetMesId >= 0) {
        const mesEl = getMessageElement(targetMesId);
        const card = mesEl ? ensureCardContainer(mesEl, targetMesId) : null;
        const word = normalizeSearchWord(tags);
        if (card) {
            card.dataset.userExpanded = '1';
            card.classList.remove('is-collapsed');
            renderCardLoading(card, word);
        }

        const detail = await fetchIllustDetail(item.id, item.thumb || '');
        messageIllustMap.set(targetMesId, { word, illust: detail });
        pushMessageHistory(targetMesId, word, detail);
        persistIllustToMessage(ctx, targetMesId, word, detail, word);
        handlers.syncFollowTabWord?.(word);
        if (card) {
            renderCardIllust(card, word, detail);
            card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (typeof toastr !== 'undefined') toastr.success('已插入到当前 AI 回复楼层');
        return;
    }

    await handlers.simulateAiMessage?.(tags, `（${item.title || 'Pixiv 插画'}）`, item);
}
