import { saveBase64AsFile } from '../../../../utils.js';
import { saveSettingsDebounced } from '../../../../../script.js';
import {
    getApiBase,
    getCurrentCharKey,
    getSettings,
    poolCache,
    proxyImg,
} from './state.js';

let drawerSearchTagHandler = null;

export function registerActionHandlers({ searchTagInDrawer } = {}) {
    if (typeof searchTagInDrawer === 'function') {
        drawerSearchTagHandler = searchTagInDrawer;
    }
}

export async function downloadOriginalIllust(illust, pageIndex = 0, pages = []) {
    if (!illust?.id) return;
    const primaryUrl = pages.length
        ? (pages[pageIndex]?.original || pages[pageIndex]?.regular || pages[pageIndex]?.small)
        : (illust.urls?.original || illust.urls?.regular || illust.urls?.small || illust.thumb);
    const fallbackUrl = pages.length
        ? (pages[pageIndex]?.regular || pages[pageIndex]?.small)
        : (illust.urls?.regular || illust.urls?.small || illust.thumb);
    if (!primaryUrl) {
        if (typeof toastr !== 'undefined') toastr.warning('未找到可下载的图片地址');
        return;
    }

    if (typeof toastr !== 'undefined') toastr.info('正在拉取原图，请稍候...');

    const tryDownload = async (targetUrl) => {
        const resp = await fetch(proxyImg(targetUrl));
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const ext = blob.type.includes('png') ? 'png'
            : (blob.type.includes('webp') ? 'webp'
                : (blob.type.includes('gif') ? 'gif' : 'jpg'));
        const pageSuffix = pageIndex > 0 ? `_p${pageIndex}` : '';
        const filename = `pixiv_${illust.id}${pageSuffix}.${ext}`;
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        return filename;
    };

    try {
        let filename;
        try {
            filename = await tryDownload(primaryUrl);
        } catch {
            if (fallbackUrl && fallbackUrl !== primaryUrl) {
                filename = await tryDownload(fallbackUrl);
            } else {
                throw new Error('原图拉取失败');
            }
        }
        if (typeof toastr !== 'undefined') toastr.success(`已下载：${filename}`);
    } catch (err) {
        if (typeof toastr !== 'undefined') toastr.error(`下载失败：${err?.message || '网络异常'}`);
    }
}

export async function feedIllustToChat(illust, customUrl = '') {
    const rawUrl = customUrl || illust?.urls?.regular || illust?.urls?.small || illust?.thumb;
    if (!rawUrl) {
        if (typeof toastr !== 'undefined') toastr.error('未找到可用图片地址');
        return;
    }
    const fileInput = document.getElementById('file_form_input');
    if (!(fileInput instanceof HTMLInputElement)) {
        if (typeof toastr !== 'undefined') toastr.error('当前页面未找到酒馆附件输入框');
        return;
    }
    try {
        const resp = await fetch(proxyImg(rawUrl));
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const ext = blob.type.includes('png') ? 'png' : (blob.type.includes('webp') ? 'webp' : 'jpg');
        const file = new File([blob], `pixiv_${illust?.id || Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' });
        const dt = new DataTransfer();
        if (fileInput.files?.length) {
            for (const f of fileInput.files) dt.items.add(f);
        }
        dt.items.add(file);
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));

        const fileForm = document.getElementById('file_form');
        if (fileForm) {
            const filesArr = Array.from(fileInput.files || []);
            const nameEl = fileForm.querySelector('.file_name');
            const sizeEl = fileForm.querySelector('.file_size');
            const totalSize = filesArr.reduce((acc, f) => acc + (f.size || 0), 0);
            const sizeText = totalSize < 1024
                ? `${totalSize} B`
                : (totalSize < 1024 * 1024 ? `${(totalSize / 1024).toFixed(1)} KB` : `${(totalSize / (1024 * 1024)).toFixed(2)} MB`);
            if (nameEl) {
                nameEl.textContent = filesArr.length === 1 ? filesArr[0].name : `${filesArr.length} 个文件`;
                nameEl.setAttribute('title', filesArr.map((f) => f.name).join('\n'));
            }
            if (sizeEl) {
                sizeEl.textContent = sizeText;
                sizeEl.setAttribute('title', String(totalSize));
            }
            fileForm.classList.remove('displayNone');
        }

        if (typeof toastr !== 'undefined') toastr.success('已将插画附加到聊天输入框，可直接发送给 AI');
    } catch (err) {
        if (typeof toastr !== 'undefined') toastr.error(`喂图失败：${err?.message || '网络异常'}`);
    }
}

export function setChatBackgroundFromIllust(illust, customUrl = '') {
    const rawUrl = customUrl || illust?.urls?.regular || illust?.urls?.small || illust?.thumb;
    if (!rawUrl) return;
    const ctx = window.SillyTavern?.getContext?.();
    const cssUrl = `url("${proxyImg(rawUrl)}")`;
    const bg1 = document.getElementById('bg1');
    if (bg1) bg1.style.backgroundImage = cssUrl;
    if (ctx?.chatMetadata) {
        ctx.chatMetadata.custom_background = cssUrl;
        ctx.saveMetadataDebounced?.();
    }
    if (typeof toastr !== 'undefined') toastr.success('已设为当前对话背景');
}

export async function saveIllustToCharacterGallery(illust, customUrl = '', pageIndex = 0, pages = []) {
    const ctx = window.SillyTavern?.getContext?.();
    const ch = !ctx?.groupId ? ctx?.characters?.[ctx?.characterId] : null;
    if (!ch?.name) {
        if (typeof toastr !== 'undefined') toastr.warning('请先进入一个角色对话再保存到角色图库');
        return;
    }

    const rawUrl = customUrl
        || (pages.length ? (pages[pageIndex]?.original || pages[pageIndex]?.regular || pages[pageIndex]?.small) : '')
        || illust?.urls?.original
        || illust?.urls?.regular
        || illust?.urls?.small
        || illust?.thumb;
    if (!rawUrl) {
        if (typeof toastr !== 'undefined') toastr.error('未找到可用图片地址');
        return;
    }

    const folder = ctx.extensionSettings?.gallery?.folders?.[ch.avatar] ?? ch.name;
    try {
        const resp = await fetch(proxyImg(rawUrl));
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('读取图片失败'));
            reader.readAsDataURL(blob);
        });
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        const ext = blob.type.includes('png') ? 'png' : (blob.type.includes('webp') ? 'webp' : 'jpg');
        const pageSuffix = pageIndex > 0 ? `_p${pageIndex}` : '';
        await saveBase64AsFile(base64, folder, `pixiv_${illust?.id || Date.now()}${pageSuffix}`, ext);
        if (typeof toastr !== 'undefined') {
            toastr.success(`已保存到「${ch.name}」图库`);
        }
    } catch (err) {
        if (typeof toastr !== 'undefined') {
            toastr.error(`保存到角色图库失败：${err?.message || '未知错误'}`);
        }
    }
}

export function blockTagToSettings(tag) {
    const clean = String(tag || '').trim();
    if (!clean) return;
    const s = getSettings();
    const list = s.blockedTags
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
    if (!list.some((t) => t.toLowerCase() === clean.toLowerCase())) {
        list.push(clean);
        s.blockedTags = list.join(',');
        poolCache.clear();
        saveSettingsDebounced();
        const input = document.getElementById('pixiv-setting-blocked-tags');
        if (input) input.value = s.blockedTags;
    }
    if (typeof toastr !== 'undefined') {
        toastr.info(`已屏蔽 Tag「${clean}」`);
    }
}

export function importTagToCurrentCharacter(tag) {
    const clean = String(tag || '').trim();
    if (!clean) return;
    const key = getCurrentCharKey();
    if (!key) {
        if (typeof toastr !== 'undefined') toastr.warning('请先进入一个角色对话再导入前置 Tag');
        return;
    }
    const s = getSettings();
    const current = String(s.characterTags[key] || '')
        .split(/[,，]+/)
        .map((t) => t.trim())
        .filter(Boolean);
    if (!current.includes(clean)) {
        current.push(clean);
    }
    const nextVal = current.join(',');
    s.characterTags[key] = nextVal;
    saveSettingsDebounced();

    const input = document.getElementById('pixiv-setting-char-tags');
    if (input) input.value = nextVal;
    if (typeof toastr !== 'undefined') {
        toastr.success(`已导入「${clean}」到当前角色前置 Tag`);
    }
}

export function showTagActionPopover(anchorEl, tag) {
    let pop = document.getElementById('pixiv-tag-popover');
    if (!pop) {
        pop = document.createElement('div');
        pop.id = 'pixiv-tag-popover';
        pop.className = 'pixiv-tag-popover is-hidden';
        pop.innerHTML = `
            <button type="button" class="pixiv-auto-btn" data-tag-act="search">搜此 Tag</button>
            <button type="button" class="pixiv-auto-btn" data-tag-act="prefix">设为角色前置</button>
            <button type="button" class="pixiv-auto-btn" data-tag-act="block">屏蔽</button>
        `;
        document.body.appendChild(pop);

        document.addEventListener('click', (e) => {
            if (!pop.contains(e.target) && !e.target.closest('.pixiv-tag-pill')) {
                pop.classList.add('is-hidden');
            }
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') pop.classList.add('is-hidden');
        });
    }

    pop.dataset.activeTag = tag;
    pop.querySelector('[data-tag-act="search"]').onclick = () => {
        pop.classList.add('is-hidden');
        drawerSearchTagHandler?.(pop.dataset.activeTag);
    };
    pop.querySelector('[data-tag-act="prefix"]').onclick = () => {
        pop.classList.add('is-hidden');
        importTagToCurrentCharacter(pop.dataset.activeTag);
    };
    pop.querySelector('[data-tag-act="block"]').onclick = () => {
        pop.classList.add('is-hidden');
        blockTagToSettings(pop.dataset.activeTag);
    };

    pop.classList.remove('is-hidden');
    const rect = anchorEl.getBoundingClientRect();
    const popW = pop.offsetWidth || 210;
    const popH = pop.offsetHeight || 32;
    const left = Math.min(window.innerWidth - popW - 8, Math.max(8, rect.left));
    const top = rect.top - popH - 6 > 8 ? rect.top - popH - 6 : Math.min(window.innerHeight - popH - 8, rect.bottom + 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
}

/**
 * 动图播放器（支持视口自动暂停、标签页不可见暂停、卡片折叠暂停、手动播放/暂停控制）
 */
export async function startUgoiraPlayer(imgEl, illustId, toggleBtn = null) {
    if (!imgEl || !illustId) return;
    const token = `${illustId}_${Date.now()}`;
    imgEl.dataset.ugoiraToken = token;

    if (typeof imgEl._ugoiraCleanup === 'function') {
        imgEl._ugoiraCleanup();
    }

    try {
        const resp = await fetch(`${getApiBase()}/illust/${encodeURIComponent(illustId)}/ugoira`);
        const data = await resp.json();
        if (!resp.ok || !data?.ok || !Array.isArray(data.frames) || !data.frames.length) return;
        if (imgEl.dataset.ugoiraToken !== token || !imgEl.isConnected) return;

        const frames = data.frames;
        let idx = 0;
        let timerId = null;
        let manualPaused = false;
        let inViewport = true;

        const updateToggleUi = () => {
            if (!toggleBtn || !toggleBtn.isConnected) return;
            toggleBtn.classList.remove('is-hidden');
            toggleBtn.classList.toggle('is-paused', manualPaused);
            toggleBtn.title = manualPaused ? '播放动图' : '暂停动图';
            toggleBtn.innerHTML = manualPaused
                ? '<i class="fa-solid fa-play"></i>'
                : '<i class="fa-solid fa-pause"></i>';
        };

        const shouldPlay = () => {
            if (!imgEl.isConnected || imgEl.dataset.ugoiraToken !== token) return false;
            if (manualPaused || document.hidden || !inViewport) return false;
            const card = imgEl.closest('.pixiv-auto-card');
            if (card && card.classList.contains('is-collapsed')) return false;
            const lightbox = imgEl.closest('.pixiv-lightbox');
            if (lightbox && lightbox.classList.contains('is-hidden')) return false;
            return true;
        };

        const clearTimer = () => {
            if (timerId !== null) {
                clearTimeout(timerId);
                timerId = null;
            }
        };

        const scheduleNext = (delay) => {
            clearTimer();
            if (!shouldPlay()) return;
            timerId = setTimeout(tick, Math.max(20, Number(delay) || 100));
        };

        const tick = () => {
            timerId = null;
            if (!shouldPlay()) return;
            const frame = frames[idx];
            if (frame?.dataUrl) {
                imgEl.src = frame.dataUrl;
            }
            idx = (idx + 1) % frames.length;
            scheduleNext(frame?.delay);
        };

        const resumeIfReady = () => {
            if (shouldPlay() && timerId === null) {
                scheduleNext(frames[idx]?.delay || 80);
            } else if (!shouldPlay()) {
                clearTimer();
            }
        };

        let observer = null;
        if (typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
                const entry = entries[0];
                if (!entry) return;
                inViewport = entry.isIntersecting;
                resumeIfReady();
            }, { threshold: 0.05 });
            observer.observe(imgEl);
        }

        const onVisChange = () => resumeIfReady();
        document.addEventListener('visibilitychange', onVisChange);

        const cleanup = () => {
            clearTimer();
            observer?.disconnect();
            document.removeEventListener('visibilitychange', onVisChange);
            if (imgEl._ugoiraController?.token === token) {
                delete imgEl._ugoiraController;
            }
        };

        imgEl._ugoiraCleanup = cleanup;
        imgEl._ugoiraController = {
            token,
            toggle: () => {
                manualPaused = !manualPaused;
                updateToggleUi();
                resumeIfReady();
                return !manualPaused;
            },
            resumeIfReady,
            isPaused: () => manualPaused,
            cleanup,
        };

        updateToggleUi();
        tick();
    } catch {
        // 动图加载失败时保留静态封面
    }
}
