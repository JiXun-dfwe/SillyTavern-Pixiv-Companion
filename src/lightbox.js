import { saveChatConditional } from '../../../../../script.js';
import {
    downloadOriginalIllust,
    feedIllustToChat,
    saveIllustToCharacterGallery,
    setChatBackgroundFromIllust,
    showTagActionPopover,
    startUgoiraPlayer,
} from './actions.js';
import { fetchIllustDetail, fetchIllustPages, togglePixivBookmark } from './api.js';
import {
    escapeHtml,
    getMessageElement,
    isArtistBlocked,
    lightboxState,
    messageHistoryMap,
    messageIllustMap,
    proxyImg,
} from './state.js';

let handlers = {
    loadIllustForMessage: null,
    stepMessageHistory: null,
    openArtistInDrawer: null,
    openRecommendInDrawer: null,
    toggleBlockArtist: null,
};

export function registerLightboxHandlers(nextHandlers = {}) {
    handlers = { ...handlers, ...nextHandlers };
}

function applyLightboxTransform(imgEl) {
    if (!imgEl) return;
    if (lightboxState.zoom <= 1) {
        lightboxState.panX = 0;
        lightboxState.panY = 0;
        imgEl.style.transform = '';
        imgEl.style.cursor = 'zoom-in';
        return;
    }
    imgEl.style.transform = `translate(${lightboxState.panX}px, ${lightboxState.panY}px) scale(${lightboxState.zoom})`;
    imgEl.style.cursor = lightboxState.isDragging ? 'grabbing' : 'grab';
}

function clampLightboxPan(imgEl, stage) {
    if (!imgEl || !stage) return;
    const maxPanX = Math.max(80, (imgEl.offsetWidth * lightboxState.zoom - stage.clientWidth) / 2 + 60);
    const maxPanY = Math.max(80, (imgEl.offsetHeight * lightboxState.zoom - stage.clientHeight) / 2 + 60);
    lightboxState.panX = Math.max(-maxPanX, Math.min(maxPanX, lightboxState.panX));
    lightboxState.panY = Math.max(-maxPanY, Math.min(maxPanY, lightboxState.panY));
}

export function buildLightbox() {
    if (document.getElementById('pixiv-lightbox')) return;
    const html = `
        <div id="pixiv-lightbox" class="pixiv-lightbox is-hidden">
            <button id="pixiv-lb-close" type="button" class="pixiv-lightbox-close-top" title="关闭">✕</button>
            <div id="pixiv-lightbox-stage" class="pixiv-lightbox-stage">
                <button id="pixiv-lb-stage-prev" type="button" class="pixiv-lightbox-nav-btn is-prev is-hidden" title="上一张"><i class="fa-solid fa-chevron-left"></i></button>
                <img id="pixiv-lightbox-img" class="pixiv-lightbox-img" src="" alt="" draggable="false" />
                <button id="pixiv-lb-stage-next" type="button" class="pixiv-lightbox-nav-btn is-next is-hidden" title="下一张"><i class="fa-solid fa-chevron-right"></i></button>
            </div>
            <div id="pixiv-lightbox-tags" class="pixiv-lightbox-tags"></div>
            <div class="pixiv-lightbox-bar">
                <div class="pixiv-lightbox-header">
                    <span id="pixiv-lightbox-title"></span>
                    <button id="pixiv-lb-artist" type="button" class="pixiv-artist-btn" title="查看该画师作品"></button>
                </div>
                <div id="pixiv-lightbox-pager" class="pixiv-lightbox-pager is-hidden">
                    <button id="pixiv-lb-group-prev" type="button" class="pixiv-auto-btn">上一组</button>
                    <button id="pixiv-lb-prev" type="button" class="pixiv-auto-btn">上一页</button>
                    <span id="pixiv-lb-page">1 / 1</span>
                    <button id="pixiv-lb-next" type="button" class="pixiv-auto-btn">下一页</button>
                    <button id="pixiv-lb-group-next" type="button" class="pixiv-auto-btn">下一组</button>
                </div>
                <div class="pixiv-lightbox-actions">
                    <button id="pixiv-lb-like" type="button" class="pixiv-auto-btn" title="Pixiv 收藏">收藏</button>
                    <button id="pixiv-lb-feed" type="button" class="pixiv-auto-btn">喂图</button>
                    <button id="pixiv-lb-gallery" type="button" class="pixiv-auto-btn">存图库</button>
                    <button id="pixiv-lb-recommend" type="button" class="pixiv-auto-btn">相似推荐</button>
                    <button id="pixiv-lb-download" type="button" class="pixiv-auto-btn">下载原图</button>
                    <button id="pixiv-lb-bg" type="button" class="pixiv-auto-btn">设为背景</button>
                    <button id="pixiv-lb-block" type="button" class="pixiv-auto-btn">屏蔽</button>
                    <a id="pixiv-lb-link" class="pixiv-auto-btn" href="#" target="_blank" rel="noopener noreferrer">原帖</a>
                </div>
            </div>
        </div>
    `;
    document.body.insertAdjacentHTML('beforeend', html);

    const lb = document.getElementById('pixiv-lightbox');
    const stage = document.getElementById('pixiv-lightbox-stage');
    const imgEl = document.getElementById('pixiv-lightbox-img');

    const resetZoomAndPan = () => {
        lightboxState.zoom = 1;
        lightboxState.panX = 0;
        lightboxState.panY = 0;
        lightboxState.isDragging = false;
        lightboxState.dragMoved = false;
        applyLightboxTransform(imgEl);
    };

    const closeLightbox = () => {
        imgEl?._ugoiraCleanup?.();
        resetZoomAndPan();
        lb?.classList.add('is-hidden');
    };

    const applyZoom = (nextZoom) => {
        const clamped = Math.min(4, Math.max(1, nextZoom));
        lightboxState.zoom = clamped;
        if (clamped <= 1) {
            lightboxState.panX = 0;
            lightboxState.panY = 0;
        } else {
            clampLightboxPan(imgEl, stage);
        }
        applyLightboxTransform(imgEl);
    };

    stage?.addEventListener('click', (e) => {
        if (lightboxState.dragMoved) {
            lightboxState.dragMoved = false;
            return;
        }
        if (e.target === stage) {
            closeLightbox();
        }
    });

    stage?.addEventListener('wheel', (e) => {
        if (lb?.classList.contains('is-hidden')) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.25 : -0.25;
        applyZoom(lightboxState.zoom + delta);
    }, { passive: false });

    imgEl?.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (lightboxState.dragMoved) {
            lightboxState.dragMoved = false;
            return;
        }
        applyZoom(lightboxState.zoom > 1 ? 1 : 2);
    });

    // PC 端放大后鼠标拖拽平移
    let ptrStartX = 0;
    let ptrStartY = 0;
    let origPanX = 0;
    let origPanY = 0;

    imgEl?.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'touch') return; // 触摸由专用 touch 事件处理
        if (lightboxState.zoom <= 1 || e.button !== 0) return;
        e.preventDefault();
        lightboxState.isDragging = true;
        lightboxState.dragMoved = false;
        ptrStartX = e.clientX;
        ptrStartY = e.clientY;
        origPanX = lightboxState.panX;
        origPanY = lightboxState.panY;
        imgEl.setPointerCapture?.(e.pointerId);
        imgEl.style.transition = 'none';
        applyLightboxTransform(imgEl);
    });

    imgEl?.addEventListener('pointermove', (e) => {
        if (!lightboxState.isDragging || e.pointerType === 'touch') return;
        const dx = e.clientX - ptrStartX;
        const dy = e.clientY - ptrStartY;
        if (!lightboxState.dragMoved && Math.hypot(dx, dy) > 4) {
            lightboxState.dragMoved = true;
        }
        lightboxState.panX = origPanX + dx;
        lightboxState.panY = origPanY + dy;
        clampLightboxPan(imgEl, stage);
        applyLightboxTransform(imgEl);
    });

    const stopPointerDrag = (e) => {
        if (e.pointerType === 'touch' || !lightboxState.isDragging) return;
        lightboxState.isDragging = false;
        imgEl.style.transition = '';
        applyLightboxTransform(imgEl);
        if (lightboxState.dragMoved) {
            setTimeout(() => { lightboxState.dragMoved = false; }, 60);
        }
    };
    imgEl?.addEventListener('pointerup', stopPointerDrag);
    imgEl?.addEventListener('pointercancel', stopPointerDrag);

    // 手机端：zoom > 1 时单指拖动平移；zoom === 1 时左右滑动切换图片
    let swipeStartX = 0;
    let swipeStartY = 0;
    let touchOrigPanX = 0;
    let touchOrigPanY = 0;
    let touchPanning = false;

    stage?.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) {
            touchPanning = false;
            return;
        }
        swipeStartX = e.touches[0].clientX || 0;
        swipeStartY = e.touches[0].clientY || 0;
        if (lightboxState.zoom > 1) {
            touchPanning = true;
            touchOrigPanX = lightboxState.panX;
            touchOrigPanY = lightboxState.panY;
            if (imgEl) imgEl.style.transition = 'none';
        } else {
            touchPanning = false;
        }
    }, { passive: true });

    stage?.addEventListener('touchmove', (e) => {
        if (!touchPanning || lightboxState.zoom <= 1 || e.touches.length !== 1) return;
        e.preventDefault();
        const dx = (e.touches[0].clientX || 0) - swipeStartX;
        const dy = (e.touches[0].clientY || 0) - swipeStartY;
        lightboxState.panX = touchOrigPanX + dx;
        lightboxState.panY = touchOrigPanY + dy;
        clampLightboxPan(imgEl, stage);
        applyLightboxTransform(imgEl);
    }, { passive: false });

    stage?.addEventListener('touchend', (e) => {
        if (touchPanning) {
            touchPanning = false;
            if (imgEl) imgEl.style.transition = '';
            return;
        }
        if (lightboxState.zoom > 1) return;
        const endX = e.changedTouches?.[0]?.clientX || 0;
        const endY = e.changedTouches?.[0]?.clientY || 0;
        const dx = endX - swipeStartX;
        const dy = endY - swipeStartY;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
            stepLightboxPage(dx < 0 ? 1 : -1);
        }
    }, { passive: true });

    document.getElementById('pixiv-lb-close')?.addEventListener('click', closeLightbox);
    document.getElementById('pixiv-lb-group-prev')?.addEventListener('click', () => stepLightboxGroup(-1));
    document.getElementById('pixiv-lb-prev')?.addEventListener('click', () => stepLightboxPage(-1));
    document.getElementById('pixiv-lb-next')?.addEventListener('click', () => stepLightboxPage(1));
    document.getElementById('pixiv-lb-group-next')?.addEventListener('click', () => stepLightboxGroup(1));
    document.getElementById('pixiv-lb-stage-prev')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stepLightboxPage(-1);
    });
    document.getElementById('pixiv-lb-stage-next')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stepLightboxPage(1);
    });
    document.getElementById('pixiv-lb-artist')?.addEventListener('click', () => {
        const illust = lightboxState.illust;
        if (!illust?.userId) return;
        closeLightbox();
        handlers.openArtistInDrawer?.(illust.userId, illust.userName || `User ${illust.userId}`);
    });
    document.getElementById('pixiv-lb-recommend')?.addEventListener('click', () => {
        const illust = lightboxState.illust;
        if (!illust?.id) return;
        closeLightbox();
        handlers.openRecommendInDrawer?.(illust.id, illust.title || `#${illust.id}`);
    });
    document.getElementById('pixiv-lb-download')?.addEventListener('click', () => {
        if (!lightboxState.illust) return;
        downloadOriginalIllust(lightboxState.illust, lightboxState.pageIndex, lightboxState.pages);
    });
    document.getElementById('pixiv-lb-like')?.addEventListener('click', async () => {
        const illust = lightboxState.illust;
        if (!illust) return;
        const result = await togglePixivBookmark(illust, lightboxState.mesId);
        if (result !== null) {
            const lbLikeBtn = document.getElementById('pixiv-lb-like');
            if (lbLikeBtn) {
                lbLikeBtn.classList.toggle('is-fav', result);
                lbLikeBtn.textContent = result ? '已收藏' : '收藏';
            }
            if (lightboxState.mesId !== null && Number.isFinite(lightboxState.mesId)) {
                const mesEl = getMessageElement(lightboxState.mesId);
                const cardLikeBtn = mesEl?.querySelector('.pixiv-auto-card [data-action="like"]');
                if (cardLikeBtn) {
                    cardLikeBtn.classList.toggle('is-fav', result);
                    cardLikeBtn.innerHTML = `<i class="${result ? 'fa-solid' : 'fa-regular'} fa-heart"></i>`;
                }
            }
        }
    });
    document.getElementById('pixiv-lb-feed')?.addEventListener('click', async () => {
        const illust = lightboxState.illust;
        if (!illust) return;
        const pages = lightboxState.pages;
        const currentUrl = pages.length
            ? (pages[lightboxState.pageIndex]?.regular || pages[lightboxState.pageIndex]?.small)
            : (illust.urls?.regular || illust.urls?.small || illust.urls?.thumb || illust.thumb);
        await feedIllustToChat(illust, currentUrl);
    });
    document.getElementById('pixiv-lb-gallery')?.addEventListener('click', async () => {
        if (!lightboxState.illust) return;
        await saveIllustToCharacterGallery(lightboxState.illust, '', lightboxState.pageIndex, lightboxState.pages);
    });
    document.getElementById('pixiv-lb-bg')?.addEventListener('click', () => {
        const illust = lightboxState.illust;
        if (!illust) return;
        const pages = lightboxState.pages;
        const currentUrl = pages.length
            ? (pages[lightboxState.pageIndex]?.regular || pages[lightboxState.pageIndex]?.small)
            : (illust.urls?.regular || illust.urls?.small || illust.urls?.thumb || illust.thumb);
        setChatBackgroundFromIllust(illust, currentUrl);
    });
    document.getElementById('pixiv-lb-block')?.addEventListener('click', () => {
        const illust = lightboxState.illust;
        if (!illust?.userId) return;
        handlers.toggleBlockArtist?.(illust.userId, illust.userName || '');
    });

    document.addEventListener('keydown', (e) => {
        if (lb?.classList.contains('is-hidden')) return;
        const tagName = document.activeElement?.tagName;
        if (tagName === 'INPUT' || tagName === 'TEXTAREA') return;
        if (e.key === 'Escape') {
            closeLightbox();
        } else if (e.key === 'ArrowLeft') {
            stepLightboxPage(-1);
        } else if (e.key === 'ArrowRight') {
            stepLightboxPage(1);
        }
    });
}

export function updateLightboxView() {
    const imgEl = document.getElementById('pixiv-lightbox-img');
    const titleEl = document.getElementById('pixiv-lightbox-title');
    const pageEl = document.getElementById('pixiv-lb-page');
    const pagerEl = document.getElementById('pixiv-lightbox-pager');
    const blockBtn = document.getElementById('pixiv-lb-block');
    const linkEl = document.getElementById('pixiv-lb-link');

    const illust = lightboxState.illust;
    if (!illust || !imgEl) return;

    const pages = lightboxState.pages;
    const currentUrl = pages.length
        ? (pages[lightboxState.pageIndex]?.regular || pages[lightboxState.pageIndex]?.small)
        : (illust.urls?.regular || illust.urls?.small || illust.urls?.thumb || illust.thumb);

    lightboxState.zoom = 1;
    lightboxState.panX = 0;
    lightboxState.panY = 0;
    lightboxState.isDragging = false;
    lightboxState.dragMoved = false;
    applyLightboxTransform(imgEl);

    imgEl._ugoiraCleanup?.();
    imgEl.src = proxyImg(currentUrl);
    delete imgEl.dataset.ugoiraToken;
    if (Number(illust.illustType) === 2 && lightboxState.pageIndex === 0) {
        startUgoiraPlayer(imgEl, illust.id);
    }
    if (titleEl) titleEl.textContent = illust.title || '';
    const artistBtn = document.getElementById('pixiv-lb-artist');
    if (artistBtn) {
        if (illust.userId) {
            artistBtn.textContent = `by ${illust.userName || illust.userId}`;
            artistBtn.style.display = '';
        } else {
            artistBtn.style.display = 'none';
        }
    }
    if (linkEl) linkEl.href = `https://www.pixiv.net/artworks/${encodeURIComponent(illust.id)}`;
    if (blockBtn) {
        blockBtn.style.display = illust.userId ? '' : 'none';
        const blocked = isArtistBlocked(illust.userId);
        blockBtn.classList.toggle('is-blocked', blocked);
        blockBtn.textContent = blocked ? '已屏蔽' : '屏蔽';
    }
    const lbLikeBtn = document.getElementById('pixiv-lb-like');
    if (lbLikeBtn) {
        const liked = Boolean(illust.isBookmarked || illust.isLiked);
        lbLikeBtn.classList.toggle('is-fav', liked);
        lbLikeBtn.textContent = liked ? '已收藏' : '收藏';
    }

    const total = Math.max(1, pages.length || Number(illust.pageCount || 1));
    if (pageEl) pageEl.textContent = `${lightboxState.pageIndex + 1} / ${total}`;
    const showNav = total > 1;
    const hasMessageContext = lightboxState.mesId !== null && Number.isFinite(lightboxState.mesId);
    const canStepGroup = (Array.isArray(lightboxState.list) && lightboxState.list.length > 1) || hasMessageContext;
    pagerEl?.classList.toggle('is-hidden', !showNav && !canStepGroup);
    document.getElementById('pixiv-lb-prev')?.classList.toggle('is-hidden', !showNav);
    pageEl?.classList.toggle('is-hidden', !showNav);
    document.getElementById('pixiv-lb-next')?.classList.toggle('is-hidden', !showNav);
    document.getElementById('pixiv-lb-group-prev')?.classList.toggle('is-hidden', !canStepGroup);
    document.getElementById('pixiv-lb-group-next')?.classList.toggle('is-hidden', !canStepGroup);

    const canStepStage = showNav || canStepGroup;
    document.getElementById('pixiv-lb-stage-prev')?.classList.toggle('is-hidden', !canStepStage);
    document.getElementById('pixiv-lb-stage-next')?.classList.toggle('is-hidden', !canStepStage);

    const tagsEl = document.getElementById('pixiv-lightbox-tags');
    if (tagsEl) {
        const lbTags = Array.isArray(illust.tags) ? illust.tags.filter(Boolean).slice(0, 16) : [];
        tagsEl.innerHTML = lbTags
            .map((t) => `<button type="button" class="pixiv-tag-pill" data-pixiv-tag="${escapeHtml(t)}" title="点击操作 Tag：${escapeHtml(t)}">#${escapeHtml(t)}</button>`)
            .join('');
        tagsEl.style.display = lbTags.length ? '' : 'none';
        tagsEl.querySelectorAll('.pixiv-tag-pill[data-pixiv-tag]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const tag = btn.dataset.pixivTag;
                if (tag) showTagActionPopover(btn, tag);
            });
        });
    }
}

export async function stepLightboxGroup(delta) {
    if (lightboxState.mesId !== null && Number.isFinite(lightboxState.mesId)) {
        const targetMesId = lightboxState.mesId;
        if (delta < 0) {
            handlers.stepMessageHistory?.(targetMesId, -1);
        } else {
            await handlers.loadIllustForMessage?.(targetMesId, true);
        }
        const updated = messageIllustMap.get(targetMesId)?.illust;
        if (updated && String(updated.id) !== String(lightboxState.illust?.id || '')) {
            await openLightbox(updated, null, -1, Number(updated.currentPage || 0), null, targetMesId);
            return true;
        }
        return false;
    }
    return stepLightboxIllust(delta);
}

export async function stepLightboxIllust(delta) {
    const list = lightboxState.list;
    if (!Array.isArray(list) || list.length <= 1) return false;
    const nextIdx = (lightboxState.listIndex + delta + list.length) % list.length;
    await openLightbox(list[nextIdx], list, nextIdx);
    return true;
}

export function syncLightboxPageToFloor() {
    const mesId = lightboxState.mesId;
    const illust = lightboxState.illust;
    if (mesId === null || !Number.isFinite(mesId) || !illust?.id) return;

    const targetPage = Math.max(0, Number(lightboxState.pageIndex) || 0);
    illust.currentPage = targetPage;

    const mapEntry = messageIllustMap.get(mesId);
    if (mapEntry?.illust && String(mapEntry.illust.id) === String(illust.id)) {
        mapEntry.illust.currentPage = targetPage;
    }

    const histEntry = messageHistoryMap.get(mesId);
    if (histEntry?.items?.length) {
        const curItem = histEntry.items[histEntry.index];
        if (curItem?.illust && String(curItem.illust.id) === String(illust.id)) {
            curItem.illust.currentPage = targetPage;
        }
    }

    const ctx = window.SillyTavern?.getContext?.();
    const msg = ctx?.chat?.[mesId];
    if (msg?.extra?.pixiv_illust && String(msg.extra.pixiv_illust.id) === String(illust.id)) {
        msg.extra.pixiv_illust.currentPage = targetPage;
        ctx.saveChatConditional?.() ?? saveChatConditional?.();
    }

    const mesEl = getMessageElement(mesId);
    const card = mesEl?.querySelector(`.pixiv-auto-card[data-mesid="${mesId}"]`);
    card?._syncPageFromLightbox?.(targetPage, lightboxState.pages);
}

export async function stepLightboxPage(delta) {
    if (!lightboxState.illust) return;
    const totalPages = Number(lightboxState.illust.pageCount || 1);
    if (totalPages > 1) {
        if (!lightboxState.pages.length) {
            lightboxState.pages = await fetchIllustPages(lightboxState.illust.id);
        }
        if (lightboxState.pages.length > 1) {
            const nextPage = lightboxState.pageIndex + delta;
            if (nextPage >= 0 && nextPage < lightboxState.pages.length) {
                lightboxState.pageIndex = nextPage;
                updateLightboxView();
                syncLightboxPageToFloor();
                return;
            }
            if (await stepLightboxGroup(delta)) return;
            lightboxState.pageIndex = (nextPage + lightboxState.pages.length) % lightboxState.pages.length;
            updateLightboxView();
            syncLightboxPageToFloor();
            return;
        }
    }
    await stepLightboxGroup(delta);
}

export async function openLightbox(illust, list = null, listIndex = -1, initialPageIndex = 0, preloadedPages = null, mesId = null) {
    buildLightbox();
    lightboxState.illust = illust;
    lightboxState.pages = Array.isArray(preloadedPages) ? preloadedPages : [];
    lightboxState.pageIndex = Math.max(0, Number(initialPageIndex) || 0);
    lightboxState.mesId = mesId !== null && Number.isFinite(Number(mesId)) ? Number(mesId) : null;
    if (Array.isArray(list)) {
        lightboxState.list = list;
        lightboxState.listIndex = listIndex >= 0 ? listIndex : list.findIndex((it) => String(it?.id) === String(illust?.id));
    } else {
        lightboxState.list = [];
        lightboxState.listIndex = -1;
    }

    if (!illust.urls?.regular && illust.id) {
        const detail = await fetchIllustDetail(illust.id, illust.thumb || '');
        lightboxState.illust = { ...illust, ...detail };
    }

    if (lightboxState.pageIndex > 0 && !lightboxState.pages.length && Number(lightboxState.illust?.pageCount || 1) > 1) {
        lightboxState.pages = await fetchIllustPages(lightboxState.illust.id);
        if (lightboxState.pageIndex >= lightboxState.pages.length) {
            lightboxState.pageIndex = 0;
        }
    }

    updateLightboxView();
    document.getElementById('pixiv-lightbox')?.classList.remove('is-hidden');
}
