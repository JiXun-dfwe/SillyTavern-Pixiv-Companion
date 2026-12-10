import {
    getSettings,
    normalizeSearchWord,
    PIXIV_WB_REGEX,
} from './state.js';

export function parsePixivWorldbookTags(worldInfoString) {
    const text = String(worldInfoString || '');
    if (!text) return [];
    const results = [];
    const seen = new Set();
    let match;
    PIXIV_WB_REGEX.lastIndex = 0;
    while ((match = PIXIV_WB_REGEX.exec(text)) !== null) {
        const type = String(match[1] || 'PIXIV').toUpperCase();
        const raw = String(match[2] || '').trim();
        const normalized = normalizeSearchWord(raw);
        if (!normalized) continue;
        const key = `${type}|${normalized}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
            type,
            isScene: type === 'PIXIV_BG',
            isCg: type === 'PIXIV_CG',
            rawTags: raw,
            word: normalized,
        });
    }
    return results;
}

export async function scanTextWithWorldbook(text) {
    const clean = String(text || '').trim();
    if (!clean) return [];
    const ctx = window.SillyTavern?.getContext?.();
    if (typeof ctx?.getWorldInfoPrompt !== 'function') return [];

    try {
        const result = await ctx.getWorldInfoPrompt([clean], 99999, true);
        const worldInfoString = result?.worldInfoString || '';
        return parsePixivWorldbookTags(worldInfoString);
    } catch (err) {
        console.warn('[Pixiv-Companion] Worldbook dry-run scan failed:', err);
        return [];
    }
}

export async function scanParagraphsWithWorldbook(blocks, maxTriggers = 2) {
    if (!Array.isArray(blocks) || !blocks.length) return [];
    const limit = Math.max(1, Number(maxTriggers) || 1);
    const triggers = [];
    const seenKeys = new Set();

    for (let i = 0; i < blocks.length; i++) {
        const text = String(blocks[i]?.textContent || '').trim();
        if (!text) continue;
        const hits = await scanTextWithWorldbook(text);
        for (const hit of hits) {
            const key = `${hit.type}|${hit.word}`;
            if (seenKeys.has(key)) continue;
            seenKeys.add(key);
            triggers.push({
                ...hit,
                blockIndex: i,
            });
            // 每个段落最多只触发 1 张插图，避免多张图贴在同一段后面
            break;
        }
        if (triggers.length >= limit) {
            return triggers;
        }
    }
    return triggers;
}

export function stripWorldbookPixivTagsFromPrompt(generateData) {
    const s = getSettings();
    if (!s.enabled || !s.onlyWorldbook || !s.worldbookStripTags) return;
    const chatArr = generateData?.chat;
    if (!Array.isArray(chatArr)) return;

    for (const msg of chatArr) {
        if (!msg) continue;
        if (typeof msg.content === 'string' && msg.content.includes('[PIXIV')) {
            msg.content = msg.content.replace(PIXIV_WB_REGEX, '').replace(/\n{3,}/g, '\n\n').trim();
        } else if (Array.isArray(msg.content)) {
            for (const part of msg.content) {
                if (part?.type === 'text' && typeof part.text === 'string' && part.text.includes('[PIXIV')) {
                    part.text = part.text.replace(PIXIV_WB_REGEX, '').replace(/\n{3,}/g, '\n\n').trim();
                }
            }
        }
    }
}
