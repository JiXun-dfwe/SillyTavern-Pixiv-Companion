import { saveChatConditional } from '../../../../../script.js';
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
    extractLastPicTrigger,
    getCharacterPrefixTags,
    getMessageElement,
    getSavedSlotIllust,
    getSettings,
    getSlotKey,
    hideRawPicTagInDom,
    messageHistoryMap,
    messageIllustMap,
    normalizeSearchWord,
    PIC_TAG_REGEX,
    proxyImg,
    runtimeFlags,
} from './state.js';
import { scanParagraphsWithWorldbook } from './worldbook.js';

const inflightMessageLoads = new Set();

let handlers = {
    syncFollowTabWord: null,
    simulateAiMessage: null,
};

export function registerCardHandlers(nextHandlers = {}) {
    handlers = { ...handlers, ...nextHandlers };
}

function getMessageTextBlocks(mesEl) {
    const mesText = mesEl?.querySelector('.mes_text');
    if (!mesText) return [];
    return Array.from(mesText.children).filter(
        (el) => !el.classList?.contains('pixiv-auto-card')
            && /^(P|BLOCKQUOTE|PRE|UL|OL|H[1-6]|HR|DIV)$/i.test(el.tagName),
    );
}

function normalizeAnchorText(str) {
    return String(str || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[*_`~>#\-\[\]()]/g, ' ')
        .replace(/\s+/g, '')
        .trim();
}

function extractPicTriggersForMessage(message, mesEl, maxCount = 8) {
    const rawMes = String(message?.mes || '');
    const blocks = getMessageTextBlocks(mesEl);
    if (!rawMes) return [];

    const parsed = [];
    PIC_TAG_REGEX.lastIndex = 0;
    let match;
    let prevEnd = 0;
    while ((match = PIC_TAG_REGEX.exec(rawMes)) !== null) {
        const tagKind = String(match[1] || 'pic').toLowerCase();
        const rawTags = String(match[2] || '').trim();
        if (!rawTags) continue;

        const beforeSlice = rawMes.slice(prevEnd, match.index);
        const beforeLines = beforeSlice
            .split(/\r?\n/)
            .map((l) => normalizeAnchorText(l))
            .filter(Boolean);
        const anchor = beforeLines.length ? beforeLines[beforeLines.length - 1] : '';

        parsed.push({
            rawTags,
            isScene: tagKind === 'pic-bg',
            isCg: tagKind === 'pic-cg',
            anchor,
            posRatio: rawMes.length > 0 ? (match.index / rawMes.length) : 0,
        });
        prevEnd = match.index + match[0].length;
        if (parsed.length >= maxCount) break;
    }

    if (!parsed.length) return [];
    if (!blocks.length) {
        return parsed.map((p) => ({
            rawTags: p.rawTags,
            isScene: p.isScene,
            isCg: p.isCg,
            blockIndex: null,
        }));
    }

    const blockNormTexts = blocks.map((el) => normalizeAnchorText(el.textContent));
    let minSearchIdx = 0;
    return parsed.map((p, idx) => {
        let matchedIdx = -1;
        if (p.anchor) {
            const needle = p.anchor.slice(-16);
            const headNeedle = p.anchor.slice(0, 16);
            for (let b = minSearchIdx; b < blockNormTexts.length; b++) {
                const hay = blockNormTexts[b];
                if (!hay) continue;
                if ((needle && hay.includes(needle)) || (headNeedle && hay.includes(headNeedle))) {
                    matchedIdx = b;
                    break;
                }
            }
        }
        if (matchedIdx < 0) {
            const approx = Math.round(p.posRatio * (blocks.length - 1));
            matchedIdx = Math.max(minSearchIdx, Math.min(blocks.length - 1, approx));
            if (parsed.length > 1 && idx < blocks.length) {
                matchedIdx = Math.max(minSearchIdx, Math.min(blocks.length - 1, matchedIdx));
            }
        }
        minSearchIdx = Math.min(blocks.length - 1, matchedIdx + 1);
        return {
            rawTags: p.rawTags,
            isScene: p.isScene,
            isCg: p.isCg,
            blockIndex: matchedIdx,
        };
    });
}

function computeAutoMiddleBlockIndex(mesEl) {
    const blocks = getMessageTextBlocks(mesEl);
    if (blocks.length < 2) return null;
    const totalLen = blocks.reduce((acc, el) => acc + String(el.textContent || '').trim().length, 0);
    if (totalLen < 120) return null;

    for (let i = 0; i < blocks.length - 1; i++) {
        if (blocks[i].tagName === 'HR' || blocks[i].querySelector('hr')) {
            return i;
        }
    }

    let accLen = 0;
    const targetLen = totalLen * 0.45;
    for (let i = 0; i < blocks.length - 1; i++) {
        accLen += String(blocks[i].textContent || '').trim().length;
        if (accLen >= targetLen) {
            return i;
        }
    }
    return Math.max(0, Math.floor((blocks.length - 1) / 2));
}

function placeCardElement(mesEl, card, insertAfterBlockIndex = null) {
    const block = mesEl?.querySelector('.mes_block');
    if (!block || !card) return;
    if (Number.isInteger(insertAfterBlockIndex) && insertAfterBlockIndex >= 0) {
        const blocks = getMessageTextBlocks(mesEl);
        if (blocks[insertAfterBlockIndex]) {
            blocks[insertAfterBlockIndex].after(card);
            card.classList.add('is-inline');
            return;
        }
    }
    block.appendChild(card);
    card.classList.remove('is-inline');
}

function ensureCardContainer(mesEl, messageId, slotIndex = 0, insertAfterBlockIndex = null) {
    const block = mesEl?.querySelector('.mes_block');
    if (!block) return null;
    let card = block.querySelector(`.pixiv-auto-card[data-mesid="${messageId}"][data-slot="${slotIndex}"]`);
    if (!card && slotIndex === 0) {
        card = block.querySelector(`.pixiv-auto-card[data-mesid="${messageId}"]:not([data-slot])`);
    }
    if (!card) {
        card = document.createElement('div');
        card.className = 'pixiv-auto-card';
        if (!getSettings().defaultExpandCard) {
            card.classList.add('is-collapsed');
        }
        card.dataset.mesid = String(messageId);
        card.dataset.slot = String(slotIndex);
    }
    placeCardElement(mesEl, card, insertAfterBlockIndex);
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
    const slotIndex = Number(card.dataset.slot || 0);
    const hist = messageHistoryMap.get(getSlotKey(mesId, slotIndex));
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
            <button type="button" class="pixiv-mini-btn" data-action="edit-tags" title="修改搜图 Tag"><i class="fa-solid fa-tags"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="feed" title="喂图：将当前图片附加到聊天输入框"><i class="fa-solid fa-paperclip"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="save-gallery" title="存图库：保存当前图片到角色图库"><i class="fa-solid fa-folder-plus"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="prev-group" title="上一组作品" ${!canGoPrev ? 'disabled' : ''}><i class="fa-solid fa-angles-left"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="prev-illust" title="上一张" ${!canGoPrev && savedPage <= 0 ? 'disabled' : ''}><i class="fa-solid fa-chevron-left"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="reroll" title="下一张"><i class="fa-solid fa-chevron-right"></i></button>
            <button type="button" class="pixiv-mini-btn" data-action="next-group" title="下一组作品"><i class="fa-solid fa-angles-right"></i></button>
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
                loadIllustForMessage(Number(card.dataset.mesid), true, null, Number(card.dataset.slot || 0));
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
    const slotIndex = Number(card.dataset.slot || 0);

    card.querySelectorAll('[data-action="hide"]').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (card.dataset.deferred === '1') {
                delete card.dataset.deferred;
                card.dataset.userExpanded = '1';
                card.classList.remove('is-collapsed');
                const ctx = window.SillyTavern?.getContext?.();
                const savedObj = getSavedSlotIllust(ctx?.chat?.[mesId], slotIndex);
                if (savedObj) {
                    savedObj.isCollapsed = false;
                    saveChatConditional();
                }
                loadIllustForMessage(mesId, false, null, slotIndex);
                return;
            }
            card.classList.toggle('is-collapsed');
            const isCollapsed = card.classList.contains('is-collapsed');
            card.dataset.userExpanded = isCollapsed ? '0' : '1';
            if (illust) {
                illust.isCollapsed = isCollapsed;
            }
            const ctx = window.SillyTavern?.getContext?.();
            const savedObj = getSavedSlotIllust(ctx?.chat?.[mesId], slotIndex);
            if (savedObj) {
                savedObj.isCollapsed = isCollapsed;
                saveChatConditional();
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
        stepMessageHistory(mesId, -1, slotIndex);
    });

    card.querySelector('[data-action="next-group"]')?.addEventListener('click', () => {
        loadIllustForMessage(mesId, true, null, slotIndex);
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
            loadIllustForMessage(mesId, true, null, slotIndex);
        });
    });

    card.querySelector('[data-action="prev-illust"]')?.addEventListener('click', async () => {
        if (switchPageFn && await switchPageFn(-1, true)) {
            return;
        }
        stepMessageHistory(mesId, -1, slotIndex);
    });

    const editorEl = card.querySelector('.pixiv-card-tag-editor');
    const editorInput = editorEl?.querySelector('input');
    const preserveChatScrollOnKeyboardClose = (anchorScrollTop) => {
        const chatEl = document.getElementById('chat');
        if (!chatEl || !Number.isFinite(anchorScrollTop)) return;
        const restoreIfJumped = () => {
            if (Math.abs(chatEl.scrollTop - anchorScrollTop) > 100) {
                chatEl.scrollTop = anchorScrollTop;
            }
        };
        requestAnimationFrame(restoreIfJumped);
        const vv = window.visualViewport;
        if (vv) {
            const onResize = () => restoreIfJumped();
            vv.addEventListener('resize', onResize, { passive: true });
            setTimeout(() => {
                vv.removeEventListener('resize', onResize);
                restoreIfJumped();
            }, 400);
        } else {
            setTimeout(restoreIfJumped, 250);
        }
    };

    card.querySelector('[data-action="edit-tags"]')?.addEventListener('click', () => {
        if (!editorEl) return;
        const wasHidden = editorEl.classList.contains('is-hidden');
        if (!wasHidden) {
            const chatEl = document.getElementById('chat');
            const savedTop = chatEl ? chatEl.scrollTop : null;
            editorInput?.blur();
            editorEl.classList.add('is-hidden');
            preserveChatScrollOnKeyboardClose(savedTop);
            return;
        }
        editorEl.classList.remove('is-hidden');
    });

    const submitCustomTags = () => {
        const val = editorInput?.value.trim() || '';
        if (!val) return;
        const chatEl = document.getElementById('chat');
        const savedTop = chatEl ? chatEl.scrollTop : null;
        editorInput?.blur();
        editorEl?.classList.add('is-hidden');
        preserveChatScrollOnKeyboardClose(savedTop);
        loadIllustForMessage(mesId, true, val, slotIndex);
    };

    card.querySelector('[data-action="apply-tags"]')?.addEventListener('click', submitCustomTags);
    card.querySelector('[data-action="cancel-tags"]')?.addEventListener('click', () => {
        const chatEl = document.getElementById('chat');
        const savedTop = chatEl ? chatEl.scrollTop : null;
        editorInput?.blur();
        editorEl?.classList.add('is-hidden');
        preserveChatScrollOnKeyboardClose(savedTop);
    });
    editorInput?.addEventListener('blur', () => {
        const chatEl = document.getElementById('chat');
        if (chatEl) {
            preserveChatScrollOnKeyboardClose(chatEl.scrollTop);
        }
    });
    editorInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submitCustomTags();
        } else if (e.key === 'Escape') {
            const chatEl = document.getElementById('chat');
            const savedTop = chatEl ? chatEl.scrollTop : null;
            editorInput?.blur();
            editorEl?.classList.add('is-hidden');
            preserveChatScrollOnKeyboardClose(savedTop);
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
        const applyPageToCard = (targetPage, totalPagesCount, { skipImgLoad = false } = {}) => {
            currentPage = targetPage;
            if (!skipImgLoad) {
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
            }
            if (pageNumEl && totalPagesCount > 0) {
                pageNumEl.textContent = `${currentPage + 1} / ${totalPagesCount}`;
            }
            const prevBtn = card.querySelector('[data-action="prev-illust"]');
            if (prevBtn) {
                const histNow = messageHistoryMap.get(getSlotKey(mesId, slotIndex));
                prevBtn.disabled = !(histNow && histNow.index > 0) && currentPage <= 0;
            }
        };

        card._syncPageFromLightbox = (targetPage, lbPages, options = {}) => {
            if (Array.isArray(lbPages) && lbPages.length) {
                pagesData = lbPages;
            }
            const total = pagesData?.length || Number(illust.pageCount || 1);
            const clamped = Math.max(0, Math.min(total - 1, Number(targetPage) || 0));
            illust.currentPage = clamped;
            applyPageToCard(clamped, total, { skipImgLoad: Boolean(options?.skipImgLoad) });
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
                const savedObj = getSavedSlotIllust(ctx?.chat?.[mesId], slotIndex);
                if (savedObj && String(savedObj.id) === String(illust.id)) {
                    savedObj.currentPage = currentPage;
                    saveChatConditional();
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
        openLightbox(illust, null, -1, currentPage, pagesData, mesId, slotIndex);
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
                loadIllustForMessage(mesId, true, null, slotIndex);
            } else {
                stepMessageHistory(mesId, -1, slotIndex);
            }
        }, { passive: true });
    }
}

export function persistIllustToMessage(ctx, messageId, word, detail, customWord = '', slotIndex = 0, extraMeta = {}) {
    const message = ctx?.chat?.[messageId];
    if (!message) return;
    if (!message.extra) message.extra = {};
    const prevSaved = getSavedSlotIllust(message, slotIndex);
    const persistedCollapsed = typeof detail.isCollapsed === 'boolean'
        ? detail.isCollapsed
        : (typeof prevSaved?.isCollapsed === 'boolean' ? prevSaved.isCollapsed : undefined);
    const insertAfterBlockIndex = extraMeta.insertAfterBlockIndex !== undefined
        ? extraMeta.insertAfterBlockIndex
        : (typeof detail.insertAfterBlockIndex === 'number' || detail.insertAfterBlockIndex === null
            ? detail.insertAfterBlockIndex
            : prevSaved?.insertAfterBlockIndex);
    const isScene = typeof extraMeta.isScene === 'boolean'
        ? extraMeta.isScene
        : (typeof detail.isScene === 'boolean' ? detail.isScene : Boolean(prevSaved?.isScene));
    const isCg = typeof extraMeta.isCg === 'boolean'
        ? extraMeta.isCg
        : (typeof detail.isCg === 'boolean' ? detail.isCg : Boolean(prevSaved?.isCg));
    const forceMode = extraMeta.forceMode || detail.forceMode || prevSaved?.forceMode || '';

    const record = {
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
        isScene,
        ...(isCg ? { isCg: true } : {}),
        ...(forceMode ? { forceMode } : {}),
        ...(insertAfterBlockIndex !== undefined ? { insertAfterBlockIndex } : {}),
        ...(typeof persistedCollapsed === 'boolean' ? { isCollapsed: persistedCollapsed } : {}),
    };

    if (slotIndex > 0 || Array.isArray(message.extra.pixiv_illusts)) {
        if (!Array.isArray(message.extra.pixiv_illusts)) {
            message.extra.pixiv_illusts = message.extra.pixiv_illust ? [message.extra.pixiv_illust] : [];
        }
        message.extra.pixiv_illusts[slotIndex] = record;
        if (slotIndex === 0 || !message.extra.pixiv_illust) {
            message.extra.pixiv_illust = record;
        }
    } else {
        message.extra.pixiv_illust = record;
    }

    if (typeof ctx.saveChat === 'function') {
        ctx.saveChat();
    } else {
        saveChatConditional();
    }
}

export function pushMessageHistory(messageId, word, illust, slotIndex = 0) {
    if (!Number.isFinite(messageId) || !illust?.id) return;
    const key = getSlotKey(messageId, slotIndex);
    let entry = messageHistoryMap.get(key);
    if (!entry) {
        entry = { items: [], index: -1 };
        messageHistoryMap.set(key, entry);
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

export function stepMessageHistory(messageId, delta, slotIndex = 0) {
    const key = getSlotKey(messageId, slotIndex);
    const entry = messageHistoryMap.get(key);
    if (!entry || !entry.items.length) return;
    const nextIdx = entry.index + delta;
    if (nextIdx < 0 || nextIdx >= entry.items.length) return;

    entry.index = nextIdx;
    const target = entry.items[nextIdx];
    const ctx = window.SillyTavern?.getContext?.();
    const prevSaved = getSavedSlotIllust(ctx?.chat?.[messageId], slotIndex);
    const mesEl = getMessageElement(messageId);
    const card = mesEl ? ensureCardContainer(mesEl, messageId, slotIndex, prevSaved?.insertAfterBlockIndex ?? null) : null;
    if (!card || !target) return;

    messageIllustMap.set(key, { word: target.word, illust: target.illust });
    persistIllustToMessage(ctx, messageId, target.word, target.illust, prevSaved?.customWord || '', slotIndex, {
        insertAfterBlockIndex: prevSaved?.insertAfterBlockIndex,
        isScene: prevSaved?.isScene,
    });
    renderCardIllust(card, target.word, target.illust);
}

export function clearMessageSlotCache(messageId) {
    const prefix = `${messageId}:`;
    for (const map of [messageIllustMap, messageHistoryMap]) {
        map.delete(messageId);
        map.delete(String(messageId));
        for (const k of map.keys()) {
            if (String(k).startsWith(prefix)) {
                map.delete(k);
            }
        }
    }
}

export function getUsedIllustIdsInChat(excludeMessageId = -1, excludeSlotIndex = -1) {
    const used = new Set();
    const ctx = window.SillyTavern?.getContext?.();
    if (Array.isArray(ctx?.chat)) {
        for (let i = 0; i < ctx.chat.length; i++) {
            const arr = ctx.chat[i]?.extra?.pixiv_illusts;
            if (i === excludeMessageId) {
                if (excludeSlotIndex >= 0 && Array.isArray(arr)) {
                    for (let k = 0; k < arr.length; k++) {
                        if (k !== excludeSlotIndex && arr[k]?.id) used.add(String(arr[k].id));
                    }
                }
                continue;
            }
            const id = ctx.chat[i]?.extra?.pixiv_illust?.id;
            if (id) used.add(String(id));
            if (Array.isArray(arr)) {
                for (const item of arr) {
                    if (item?.id) used.add(String(item.id));
                }
            }
        }
    }
    const hist = messageHistoryMap.get(excludeSlotIndex > 0 ? getSlotKey(excludeMessageId, excludeSlotIndex) : excludeMessageId);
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
        const savedList = Array.isArray(msg.extra?.pixiv_illusts) ? msg.extra.pixiv_illusts : null;
        const rawTags = extractLastPicTags(msg.mes);
        const isTaglessAutoMode = s.onlyBookmarks || s.onlyDiscovery || (s.onlyFollowedArtists && s.onlyFollowedArtistsRandom);
        const skipAsFirst = i === 0 && s.skipFirstFloor;
        const shouldHaveCard = Boolean(
            saved
            || (savedList && savedList.length > 0)
            || rawTags
            || ((s.manualTagMode || isTaglessAutoMode) && i === ctx.chat.length - 1 && !skipAsFirst),
        );
        if (!shouldHaveCard) {
            if (s.onlyWorldbook && !skipAsFirst && (maxRecent === 0 || renderedCount < maxRecent)) {
                loadIllustForMessage(i, false);
            }
            continue;
        }

        renderedCount++;
        if (maxRecent > 0 && renderedCount > maxRecent) {
            const mesEl = getMessageElement(i);
            if (!mesEl) continue;
            hideRawPicTagInDom(mesEl);
            const slots = savedList && savedList.length ? savedList : [saved];
            slots.forEach((slotSaved, slotIdx) => {
                const card = ensureCardContainer(mesEl, i, slotIdx, slotSaved?.insertAfterBlockIndex ?? null);
                if (!card) return;
                const label = slotSaved
                    ? [slotSaved.title, slotSaved.userName ? `by ${slotSaved.userName}` : ''].filter(Boolean).join(' · ')
                    : (normalizeSearchWord(rawTags) || '历史配图');
                renderCardDeferredCollapsed(card, `${label}（已折叠，点击加载）`);
            });
        } else {
            const mesEl = getMessageElement(i);
            mesEl?.querySelectorAll(`.pixiv-auto-card[data-mesid="${i}"]`).forEach((existingCard) => {
                if (existingCard?.dataset?.deferred === '1') {
                    delete existingCard.dataset.deferred;
                    existingCard.classList.remove('is-collapsed');
                }
            });
            loadIllustForMessage(i, false);
        }
    }
}

export async function loadIllustForMessage(messageId, forceNext = false, customWord = null, slotIndex = 0, options = {}) {
    const s = getSettings();
    if (!s.enabled) return;

    const ctx = window.SillyTavern?.getContext?.();
    const message = ctx?.chat?.[messageId];
    if (!message || message.is_user || message.is_system) return;

    const mesEl = getMessageElement(messageId);
    if (!mesEl) return;

    const isTopLevelLoad = !forceNext && customWord === null && !options.singleSlot;
    if (isTopLevelLoad && inflightMessageLoads.has(messageId)) {
        return;
    }
    if (isTopLevelLoad) {
        inflightMessageLoads.add(messageId);
    }

    try {
        // 先清理并展开可能被 HTML5 解析器包裹在 <pic*> 内的正文段落，再提取多段标签锚点
        hideRawPicTagInDom(mesEl);

        const lastPicTrig = extractLastPicTrigger(message.mes);
        const rawTags = lastPicTrig?.rawTags || '';
        const allPicTriggers = (!forceNext && customWord === null && !options.singleSlot && rawTags)
            ? extractPicTriggersForMessage(message, mesEl, 8)
            : [];

        // 恢复或渲染多图楼层
        const savedList = Array.isArray(message.extra?.pixiv_illusts) ? message.extra.pixiv_illusts : null;
        if (!forceNext && customWord === null && !options.singleSlot && savedList && savedList.length > 0) {
            for (let k = 0; k < savedList.length; k++) {
                const item = savedList[k];
                if (!item || !item.id) continue;
                const slotKey = getSlotKey(messageId, k);
                const card = ensureCardContainer(mesEl, messageId, k, item.insertAfterBlockIndex ?? null);
                if (!card) continue;
                pushMessageHistory(messageId, item.word || '', item, k);
                messageIllustMap.set(slotKey, { word: item.word || '', illust: item });
                renderCardIllust(card, item.word || '', item);
            }
            return;
        }

        const savedIllust = getSavedSlotIllust(message, slotIndex);
        const isTaglessMode = s.onlyBookmarks || s.onlyDiscovery || (s.onlyFollowedArtists && s.onlyFollowedArtistsRandom);

        // AI 输出标签：只看 AI 输出的标签位置与数量，不限制位置和数量
        if (
            isTopLevelLoad
            && !savedIllust
            && rawTags
            && allPicTriggers.length > 0
        ) {
            const charPrefix = getCharacterPrefixTags();
            for (let k = 0; k < allPicTriggers.length; k++) {
                const trig = allPicTriggers[k];
                const trigWord = trig.isScene
                    ? normalizeSearchWord(trig.rawTags)
                    : normalizeSearchWord(charPrefix ? `${charPrefix},${trig.rawTags}` : trig.rawTags);
                if (!trigWord) continue;
                await loadIllustForMessage(messageId, false, null, k, {
                    singleSlot: true,
                    overrideWord: trigWord,
                    isScene: Boolean(trig.isScene && s.scenePurify),
                    isCg: trig.isCg,
                    forceMode: trig.isCg && s.cgForceR18 ? 'r18' : '',
                    insertAfterBlockIndex: trig.blockIndex,
                });
            }
            return;
        }

        if (
            messageId === 0
            && s.skipFirstFloor
            && !rawTags
            && !savedIllust
            && customWord === null
            && !options.overrideWord
        ) {
            return;
        }

        // 世界书模式：开启「按命中段落原位插入」时按命中段落与单楼最多插图数插入；否则跟随通用插图位置
        if (
            isTopLevelLoad
            && !savedIllust
            && !rawTags
            && s.onlyWorldbook
        ) {
            const blocks = getMessageTextBlocks(mesEl);
            const wbMaxTriggers = s.worldbookInlineInsert
                ? s.maxIllustsPerFloor
                : (s.insertPosition === 'middle_end' ? 2 : 1);
            const triggers = await scanParagraphsWithWorldbook(blocks, wbMaxTriggers);
            if (!triggers.length) return;

            if (s.worldbookSkipDuplicate && triggers.length === 1 && triggers[0].word === runtimeFlags.lastWorldbookTags) {
                return;
            }
            runtimeFlags.lastWorldbookTags = triggers[0].word;

            const charPrefix = getCharacterPrefixTags();
            const middleIdx = (!s.worldbookInlineInsert && (s.insertPosition === 'middle' || s.insertPosition === 'middle_end'))
                ? computeAutoMiddleBlockIndex(mesEl)
                : null;
            const listToRender = (!s.worldbookInlineInsert && s.insertPosition === 'middle_end')
                ? (triggers.length >= 2 ? [triggers[0], triggers[1]] : [triggers[0], triggers[0]])
                : triggers;

            for (let k = 0; k < listToRender.length; k++) {
                const trig = listToRender[k];
                const trigWord = trig.isScene
                    ? trig.word
                    : normalizeSearchWord(charPrefix ? `${charPrefix},${trig.word}` : trig.word);
                if (!trigWord) continue;
                const targetPos = s.worldbookInlineInsert
                    ? trig.blockIndex
                    : (s.insertPosition === 'middle_end'
                        ? (k === 0 ? middleIdx : null)
                        : (s.insertPosition === 'middle' ? middleIdx : null));
                await loadIllustForMessage(messageId, false, null, k, {
                    singleSlot: true,
                    overrideWord: trigWord,
                    isScene: Boolean(trig.isScene && s.scenePurify),
                    isCg: trig.isCg,
                    forceMode: trig.isCg && s.cgForceR18 ? 'r18' : '',
                    insertAfterBlockIndex: targetPos,
                });
            }
            return;
        }

        // 无标签/手动模式的「中段及末尾（2张）」
        if (
            isTopLevelLoad
            && !savedIllust
            && !rawTags
            && s.insertPosition === 'middle_end'
            && (s.manualTagMode || isTaglessMode)
        ) {
            const middleIdx = computeAutoMiddleBlockIndex(mesEl);
            for (let k = 0; k < 2; k++) {
                await loadIllustForMessage(messageId, false, null, k, {
                    singleSlot: true,
                    insertAfterBlockIndex: k === 0 ? middleIdx : null,
                });
            }
            return;
        }

        if (s.onlyWorldbook && !savedIllust && !rawTags && customWord === null && !options.overrideWord) {
            return;
        }

        if (!rawTags && !savedIllust && customWord === null && !options.overrideWord && !s.manualTagMode && !isTaglessMode) return;

        const isScene = typeof options.isScene === 'boolean'
            ? options.isScene
            : (typeof savedIllust?.isScene === 'boolean'
                ? savedIllust.isScene
                : Boolean(lastPicTrig?.isScene && s.scenePurify));
        const isCg = typeof options.isCg === 'boolean'
            ? options.isCg
            : (typeof savedIllust?.isCg === 'boolean'
                ? savedIllust.isCg
                : Boolean(lastPicTrig?.isCg));
        const forceMode = options.forceMode || savedIllust?.forceMode || (isCg && s.cgForceR18 ? 'r18' : '');

        let word = '';
        let activeCustomWord = '';
        if (customWord !== null) {
            word = normalizeSearchWord(customWord);
            activeCustomWord = word;
        } else if (options.overrideWord) {
            word = options.overrideWord;
        } else if (savedIllust?.customWord) {
            word = savedIllust.customWord;
            activeCustomWord = savedIllust.customWord;
        } else if (s.manualTagMode) {
            word = normalizeSearchWord(s.manualTags) || normalizeSearchWord(getCharacterPrefixTags());
        } else if (savedIllust?.word && (forceNext || !rawTags)) {
            word = savedIllust.word;
        } else {
            const charPrefix = isScene ? '' : getCharacterPrefixTags();
            const combinedTags = charPrefix ? `${charPrefix},${rawTags}` : rawTags;
            word = normalizeSearchWord(combinedTags);
            if (!word && isTaglessMode) {
                word = s.onlyBookmarks ? '收藏随机' : (s.onlyDiscovery ? '发现页随机' : '关注画师随机');
            }
        }
        if (!word) {
            if (s.manualTagMode) {
                const card = ensureCardContainer(mesEl, messageId, slotIndex);
                if (card) renderCardError(card, '手动 Tag', '手动 Tag 模式已开启，请先在扩展面板填写搜图 Tag');
            }
            return;
        }
        handlers.syncFollowTabWord?.(word);

        const resolvedInsertIndex = options.insertAfterBlockIndex !== undefined
            ? options.insertAfterBlockIndex
            : (savedIllust?.insertAfterBlockIndex !== undefined
                ? savedIllust.insertAfterBlockIndex
                : (allPicTriggers.length >= 1
                    ? allPicTriggers[0].blockIndex
                    : (s.insertPosition === 'middle' ? computeAutoMiddleBlockIndex(mesEl) : null)));

    const card = ensureCardContainer(mesEl, messageId, slotIndex, resolvedInsertIndex);
    if (!card) return;

    const slotKey = getSlotKey(messageId, slotIndex);
    if (!forceNext && customWord === null && savedIllust && savedIllust.id) {
        const displayWord = savedIllust.word || word;
        pushMessageHistory(messageId, displayWord, savedIllust, slotIndex);
        messageIllustMap.set(slotKey, { word: displayWord, illust: savedIllust });
        renderCardIllust(card, displayWord, savedIllust);
        return;
    }

    const existing = messageIllustMap.get(slotKey);
    const prevIllust = savedIllust || existing?.illust || null;
    if (!forceNext && existing && existing.word === word && existing.illust) {
        pushMessageHistory(messageId, word, existing.illust, slotIndex);
        renderCardIllust(card, word, existing.illust);
        return;
    }

    if (!forceNext || !prevIllust) {
        renderCardLoading(card, word);
    }

    try {
        const pool = await fetchPoolForTags(word, { isScene, isCg, forceMode });
        if (!pool.items.length) {
            if (forceNext && prevIllust) {
                renderCardIllust(card, word, prevIllust);
                if (typeof toastr !== 'undefined') toastr.info('当前标签暂无更多匹配插画，已保留原图');
                return;
            }
            renderCardError(card, word, '未找到匹配插画（可尝试减少或改用日文 Tag）');
            return;
        }

        const usedIds = getUsedIllustIdsInChat(messageId, slotIndex);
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

        const totalPages = Number(detail?.pageCount || 1);
        if (s.randomMultiPage && totalPages > 1 && Number(detail?.illustType || 0) !== 2) {
            let randomPage = Math.floor(Math.random() * totalPages);
            if (prevIllust && String(prevIllust.id) === String(detail.id) && randomPage === Number(prevIllust.currentPage || 0)) {
                randomPage = (randomPage + 1 + Math.floor(Math.random() * (totalPages - 1))) % totalPages;
            }
            detail.currentPage = randomPage;
            if (randomPage > 0) {
                const pages = await fetchIllustPages(detail.id).catch(() => null);
                const pageObj = Array.isArray(pages) ? pages[randomPage] : null;
                if (pageObj) {
                    detail.urls = {
                        ...detail.urls,
                        small: pageObj.small || pageObj.regular || detail.urls?.small,
                        regular: pageObj.regular || pageObj.small || detail.urls?.regular,
                        original: pageObj.original || pageObj.regular || detail.urls?.original,
                    };
                }
            }
        }

        detail.isScene = isScene;
        if (isCg) detail.isCg = true;
        if (forceMode) detail.forceMode = forceMode;
        detail.insertAfterBlockIndex = resolvedInsertIndex;
        pushMessageHistory(messageId, word, detail, slotIndex);
        messageIllustMap.set(slotKey, { word, illust: detail });
        persistIllustToMessage(ctx, messageId, word, detail, activeCustomWord, slotIndex, {
            insertAfterBlockIndex: resolvedInsertIndex,
            isScene,
            isCg,
            forceMode,
        });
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
    } finally {
        if (isTopLevelLoad) {
            inflightMessageLoads.delete(messageId);
        }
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
