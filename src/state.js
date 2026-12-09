import { extension_settings } from '../../../../extensions.js';
import {
    extension_prompt_roles,
    extension_prompt_types,
    setExtensionPrompt,
} from '../../../../../script.js';

export const EXTENSION_NAME = 'Pixiv-Companion';
export const API_BASE = '/api/plugins/pixiv-proxy';

export const PIC_TAG_REGEX = /<pic\s+tags\s*=\s*["']([^"']+)["']\s*\/?>/gi;

export const DEFAULT_PROMPT_TEMPLATE = `[配图规则]
在每次回复的最后，根据当前画面场景、角色外貌与情绪，输出一行配图标签：<pic tags="标签1,标签2,标签3,标签4" />。
要求：优先使用 Pixiv 常见日文标签（如 女の子, 白髪, 赤目, 笑顔, カフェ, 夜景），可输出 3~6 个词，用英文逗号分隔。`;

export const defaultSettings = {
    enabled: true,
    showFab: true,
    fabX: null, // 悬浮按钮位置(px)，null 表示默认右下角
    fabY: null,
    drawerX: null, // 悬浮抽屉位置(px)，null 表示默认位置
    drawerY: null,
    phpsessid: '',
    mode: 'safe', // 'safe' | 'all' | 'r18'
    order: 'date_d', // 'date_d' | 'popular_d'
    qualityBoost: true,
    qualityThreshold: '1000users入り',
    minLikes: 0,
    aiFilter: 'all', // 'all' | 'hide_ai' | 'only_ai'
    hideManga: false,
    hideUgoira: false,
    onlyBookmarks: false,
    onlyDiscovery: false,
    onlyFollowedArtists: false,
    onlyFollowedArtistsRandom: false,
    hideNoIllustArtists: false,
    manualTagMode: false,
    manualTags: '',
    maxRecentRenderFloors: 10,
    blurMask: false,
    defaultExpandCard: true,
    defaultExpandActions: false,
    autoInjectPrompt: false,
    promptPosition: extension_prompt_types.IN_CHAT,
    promptDepth: 0,
    promptRole: extension_prompt_roles.SYSTEM,
    promptTemplate: DEFAULT_PROMPT_TEMPLATE,
    blockedTags: '漫画,4コマ,講座,R-18G',
    blockedUsers: [],
    characterTags: {}, // charKey -> string
    savedBookmarkTags: [], // 持久化保存的站内收藏标签
};

// 运行时共享状态
export const poolCache = new Map();
export const messageIllustMap = new Map();
export const messageHistoryMap = new Map(); // mesId -> { items: [{ word, illust }], index: number }

export const runtimeFlags = {
    lastChatWord: '女の子,笑顔',
    cachedFollowedUserIds: null,
};

export const galleryState = {
    tab: 'discovery', // 'discovery' | 'ranking' | 'following' | 'bookmarks' | 'search' | 'chat' | 'recommend' | 'artist'
    rankingMode: 'daily', // 'daily' | 'weekly' | 'monthly' | 'rookie'
    keyword: '',
    searchKeyword: '',
    searchType: 'illust', // 'illust' | 'user'
    userResults: [],
    artistId: '',
    artistName: '',
    artistFilter: '',
    followingRest: 'show', // 'show' | 'hide'
    followingUsers: [],
    followingLoaded: false,
    bookmarkTags: [],
    savedTagsCollapsed: false,
    recommendId: '',
    recommendTitle: '',
    page: 1,
    items: [],
    loading: false,
};

export const tabSnapshots = {
    discovery: { items: [], page: 1, keyword: '' },
    ranking: { items: [], page: 1, keyword: '', rankingMode: 'daily' },
    bookmarks: { items: [], page: 1, keyword: '' },
    search: { items: [], page: 1, keyword: '' },
    chat: { items: [], page: 1, keyword: '' },
};

export const lightboxState = {
    illust: null,
    pages: [],
    pageIndex: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    isDragging: false,
    dragMoved: false,
    list: [],
    listIndex: -1,
    mesId: null,
};

export const drawerDetailState = {
    illust: null,
    list: [],
    listIndex: -1,
    pages: [],
    scrollTopBeforeDetail: 0,
};

export const drawerBackStack = [];

export function getSettings() {
    if (!extension_settings[EXTENSION_NAME]) {
        extension_settings[EXTENSION_NAME] = { ...defaultSettings };
    }
    const s = extension_settings[EXTENSION_NAME];
    if (typeof s.enabled !== 'boolean') s.enabled = true;
    if (typeof s.showFab !== 'boolean') s.showFab = true;
    if (!Number.isFinite(s.fabX)) s.fabX = null;
    if (!Number.isFinite(s.fabY)) s.fabY = null;
    if (!Number.isFinite(s.drawerX)) s.drawerX = null;
    if (!Number.isFinite(s.drawerY)) s.drawerY = null;
    if (typeof s.phpsessid !== 'string') s.phpsessid = '';
    if (!['safe', 'all', 'r18'].includes(s.mode)) s.mode = 'safe';
    if (!['date_d', 'popular_d'].includes(s.order)) s.order = 'date_d';
    if (typeof s.qualityBoost !== 'boolean') s.qualityBoost = true;
    if (!['500users入り', '1000users入り', '5000users入り', '10000users入り'].includes(s.qualityThreshold)) {
        s.qualityThreshold = '1000users入り';
    }
    if (!Number.isFinite(Number(s.minLikes)) || Number(s.minLikes) < 0) {
        s.minLikes = 0;
    } else {
        s.minLikes = Math.min(1000000, Math.floor(Number(s.minLikes)));
    }
    if (!['all', 'hide_ai', 'only_ai'].includes(s.aiFilter)) s.aiFilter = 'all';
    if (typeof s.hideManga !== 'boolean') s.hideManga = false;
    if (typeof s.hideUgoira !== 'boolean') s.hideUgoira = false;
    if (typeof s.onlyBookmarks !== 'boolean') s.onlyBookmarks = false;
    if (typeof s.onlyDiscovery !== 'boolean') s.onlyDiscovery = false;
    if (typeof s.onlyFollowedArtists !== 'boolean') s.onlyFollowedArtists = false;
    if (typeof s.onlyFollowedArtistsRandom !== 'boolean') s.onlyFollowedArtistsRandom = false;
    if (typeof s.hideNoIllustArtists !== 'boolean') s.hideNoIllustArtists = false;
    if (typeof s.manualTagMode !== 'boolean') s.manualTagMode = false;
    if (typeof s.manualTags !== 'string') s.manualTags = '';
    if (s.onlyBookmarks) {
        s.onlyDiscovery = false;
        s.onlyFollowedArtists = false;
        s.manualTagMode = false;
    } else if (s.onlyDiscovery) {
        s.onlyFollowedArtists = false;
        s.manualTagMode = false;
    } else if (s.onlyFollowedArtists) {
        s.manualTagMode = false;
    }
    if (!Number.isFinite(Number(s.maxRecentRenderFloors)) || Number(s.maxRecentRenderFloors) < 0) {
        s.maxRecentRenderFloors = 10;
    } else {
        s.maxRecentRenderFloors = Math.min(200, Math.floor(Number(s.maxRecentRenderFloors)));
    }
    if (typeof s.blurMask !== 'boolean') s.blurMask = false;
    if (typeof s.defaultExpandCard !== 'boolean') s.defaultExpandCard = true;
    if (typeof s.defaultExpandActions !== 'boolean') s.defaultExpandActions = false;
    if (typeof s.autoInjectPrompt !== 'boolean') s.autoInjectPrompt = false;
    if (![extension_prompt_types.IN_PROMPT, extension_prompt_types.IN_CHAT, extension_prompt_types.BEFORE_PROMPT].includes(Number(s.promptPosition))) {
        s.promptPosition = extension_prompt_types.IN_CHAT;
    } else {
        s.promptPosition = Number(s.promptPosition);
    }
    if (!Number.isFinite(Number(s.promptDepth)) || Number(s.promptDepth) < 0) {
        s.promptDepth = 0;
    } else {
        s.promptDepth = Math.min(100, Math.floor(Number(s.promptDepth)));
    }
    if (![extension_prompt_roles.SYSTEM, extension_prompt_roles.USER, extension_prompt_roles.ASSISTANT].includes(Number(s.promptRole))) {
        s.promptRole = extension_prompt_roles.SYSTEM;
    } else {
        s.promptRole = Number(s.promptRole);
    }
    if (typeof s.promptTemplate !== 'string' || !s.promptTemplate.trim()) {
        s.promptTemplate = DEFAULT_PROMPT_TEMPLATE;
    }
    if (typeof s.blockedTags !== 'string') s.blockedTags = defaultSettings.blockedTags;
    if (!Array.isArray(s.blockedUsers)) s.blockedUsers = [];
    if (!s.characterTags || typeof s.characterTags !== 'object') s.characterTags = {};
    if (!Array.isArray(s.savedBookmarkTags)) s.savedBookmarkTags = [];
    return s;
}

export function syncExtensionPrompt() {
    const s = getSettings();
    const content = s.enabled && s.autoInjectPrompt ? String(s.promptTemplate || '').trim() : '';
    if (!content) {
        setExtensionPrompt(
            EXTENSION_NAME,
            '',
            extension_prompt_types.NONE,
            0,
            false,
            extension_prompt_roles.SYSTEM,
        );
        return;
    }
    setExtensionPrompt(
        EXTENSION_NAME,
        content,
        s.promptPosition,
        s.promptDepth,
        false,
        s.promptRole,
    );
}

export function getCurrentCharKey() {
    const ctx = window.SillyTavern?.getContext?.();
    if (!ctx) return '';
    if (ctx.groupId) return `group:${ctx.groupId}`;
    const ch = ctx.characters?.[ctx.characterId];
    if (ch?.avatar) return `char:${ch.avatar}`;
    if (ch?.name) return `name:${ch.name}`;
    return '';
}

export function getCharacterPrefixTags() {
    const key = getCurrentCharKey();
    if (!key) return '';
    return String(getSettings().characterTags[key] || '').trim();
}

export function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function proxyImg(url) {
    if (!url) return '';
    return `${API_BASE}/img?url=${encodeURIComponent(url)}`;
}

export function normalizeSearchWord(rawTags) {
    return String(rawTags || '')
        .split(/[,，、|]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12)
        .join(' ');
}

export function extractLastPicTags(rawText) {
    if (!rawText) return '';
    PIC_TAG_REGEX.lastIndex = 0;
    let match;
    let lastTags = '';
    while ((match = PIC_TAG_REGEX.exec(rawText)) !== null) {
        lastTags = match[1].trim();
    }
    return lastTags;
}

export function extractIllustIdFromInput(raw) {
    const str = String(raw || '').trim();
    if (/^\d{5,12}$/.test(str)) return str;
    const m1 = str.match(/pixiv\.net\/(?:[a-z]{2}\/)?artworks\/(\d+)/i);
    if (m1) return m1[1];
    const m2 = str.match(/illust_id=(\d+)/i);
    if (m2) return m2[1];
    return '';
}

export function getMessageElement(messageId) {
    return document.querySelector(`#chat .mes[mesid="${messageId}"]`);
}

export function hideRawPicTagInDom(mesEl) {
    const textEl = mesEl?.querySelector('.mes_text');
    if (!textEl) return;
    textEl.querySelectorAll('pic').forEach((el) => el.remove());
    if (textEl.innerHTML.includes('&lt;pic')) {
        textEl.innerHTML = textEl.innerHTML.replace(/&lt;pic\s+tags\s*=[\s\S]*?\/?&gt;/gi, '');
    }
}

export function isArtistBlocked(userId) {
    const uid = String(userId || '').trim();
    if (!uid) return false;
    return (getSettings().blockedUsers || []).some(
        (u) => (typeof u === 'object' && u ? String(u.id) : String(u)) === uid,
    );
}
