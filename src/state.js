import { extension_settings } from '../../../../extensions.js';
import {
    extension_prompt_roles,
    extension_prompt_types,
    setExtensionPrompt,
} from '../../../../../script.js';

export const EXTENSION_NAME = 'Pixiv-Companion';
export const API_BASE = '/api/plugins/pixiv-proxy';

export const PIC_TAG_REGEX = /<(pic(?:-bg|-cg)?)\s+tags\s*=\s*["']([^"']+)["'][^>]*\/?>/gi;
export const PIXIV_WB_REGEX = /\[(PIXIV|PIXIV_BG|PIXIV_CG)\s*:\s*([^\]]+)\]/gi;

export const SCENE_EXCLUDE_TAGS = new Set([
    '1girl', '1boy', '2girls', '2boys', 'multiple girls', 'multiple boys',
    'girl', 'boy', '女の子', '男の子', 'オリジナルキャラクター', '立ち絵', 'ちびキャラ',
]);

export const SCENE_BOOST_TAGS = [
    '風景', '背景', '背景のみ', '誰もいない', '夜景', '自然', '街並み', '空',
];

export const CG_EXCLUDE_TAGS = new Set([
    '立ち絵', '落書き', '練習', 'アイコン', 'ちびキャラ', '4コマ', '漫画', '設定画', '三面図',
]);

export const CG_BOOST_TAGS = [
    '一枚絵', '背景', '光', '逆光', '陰影', '極上の構図', '構図', '雰囲気', '綺麗', '夕暮れ', '夜景',
];

export function buildDefaultPromptTemplate(tagCount = 1, placement = 'end') {
    const count = Math.max(1, Math.min(5, Math.floor(Number(tagCount) || 1)));
    const countText = count === 1
        ? '输出 1 个配图标签'
        : `根据剧情节奏输出 1~${count} 个配图标签，同一段落不重复输出`;
    const placeText = placement === 'inline'
        ? '在正文中场景切换、动作转折或情绪高潮的段落之间单独成行插入'
        : (placement === 'mixed'
            ? '在正文关键段落之间或回复末尾插入'
            : '在每次回复的最后单独成行输出');

    return `<插图规则>
${placeText}，${countText}。按画面类型选用以下标签之一：
- 常规人物与场景：<pic tags="标签1,标签2,…" />
- 纯风景/背景空镜（不含人物）：<pic-bg tags="场景1,场景2,时间/天气" />
- 重要亲密/R-18/NSFW 剧情 CG：<pic-cg tags="R-18,NSFW动作/体位/亲密接触,神情/体态,场景" />
要求：
1. 优先使用 Pixiv 常见日文标签（如 女の子, 白髪, 赤目, 笑顔, カフェ, 夜景），每组输出 1~3 个词，用英文逗号分隔。
2. 涉及成人/NSFW/亲密剧情时优先选用 <pic-cg>，并侧重使用 Pixiv 常见 R-18 日文标签（如 R-18, 裸, 乳首, 胸, 汗, 事後, 正常位, 後背位, 騎乗位, パイズリ, フェラ, 絶頂 等，按剧情实际尺度选用）。
3. 标签需紧贴当前段落画面；若在正文中间插入，需独立成行，不要打断句子。
</插图规则>`;
}

export const DEFAULT_PROMPT_TEMPLATE = buildDefaultPromptTemplate(1, 'end');

export const defaultSettings = {
    enabled: true,
    showFab: true,
    fabX: null, // 悬浮按钮位置(px)，null 表示默认右下角
    fabY: null,
    drawerX: null, // 悬浮抽屉位置(px)，null 表示默认位置
    drawerY: null,
    proxyBaseUrl: '',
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
    onlyWorldbook: false,
    skipFirstFloor: true,
    maxRecentRenderFloors: 10,
    insertPosition: 'end', // 'end' | 'middle' | 'middle_end'
    maxIllustsPerFloor: 2,
    worldbookInlineInsert: true,
    worldbookStripTags: true,
    worldbookSkipDuplicate: false,
    drawerFilters: {
        mode: 'safe',
        order: 'date_d',
        aiFilter: 'all',
        hideManga: false,
        hideUgoira: false,
        qualityBoost: true,
        qualityThreshold: '1000users入り',
        minLikes: 0,
    },
    cgForceR18: false,
    scenePurify: true,
    searchMode: 's_tag', // 's_tag' | 's_tag_full'
    blurMask: false,
    randomMultiPage: true,
    defaultExpandCard: true,
    defaultExpandActions: false,
    autoInjectPrompt: false,
    promptPosition: extension_prompt_types.IN_CHAT,
    promptDepth: 0,
    promptRole: extension_prompt_roles.SYSTEM,
    promptTagCount: 1,
    promptTagPlacement: 'end',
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
    lastWorldbookTags: '',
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
    if (typeof s.proxyBaseUrl !== 'string') s.proxyBaseUrl = '';
    else s.proxyBaseUrl = s.proxyBaseUrl.trim().replace(/\/+$/, '');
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
    if (typeof s.onlyWorldbook !== 'boolean') s.onlyWorldbook = false;
    if (typeof s.skipFirstFloor !== 'boolean') s.skipFirstFloor = true;
    if (s.onlyBookmarks) {
        s.onlyDiscovery = false;
        s.onlyFollowedArtists = false;
        s.manualTagMode = false;
        s.onlyWorldbook = false;
    } else if (s.onlyDiscovery) {
        s.onlyFollowedArtists = false;
        s.manualTagMode = false;
        s.onlyWorldbook = false;
    } else if (s.onlyFollowedArtists) {
        s.manualTagMode = false;
        s.onlyWorldbook = false;
    } else if (s.manualTagMode) {
        s.onlyWorldbook = false;
    }
    if (!Number.isFinite(Number(s.maxRecentRenderFloors)) || Number(s.maxRecentRenderFloors) < 0) {
        s.maxRecentRenderFloors = 10;
    } else {
        s.maxRecentRenderFloors = Math.min(200, Math.floor(Number(s.maxRecentRenderFloors)));
    }
    if (!['end', 'middle', 'middle_end'].includes(s.insertPosition)) {
        s.insertPosition = 'end';
    }
    if (typeof s.cgForceR18 !== 'boolean') s.cgForceR18 = false;
    if (!Number.isFinite(Number(s.maxIllustsPerFloor)) || Number(s.maxIllustsPerFloor) < 1) {
        s.maxIllustsPerFloor = 2;
    } else {
        s.maxIllustsPerFloor = Math.min(5, Math.floor(Number(s.maxIllustsPerFloor)));
    }
    if (typeof s.worldbookInlineInsert !== 'boolean') s.worldbookInlineInsert = true;
    if (typeof s.worldbookStripTags !== 'boolean') s.worldbookStripTags = true;
    if (typeof s.worldbookSkipDuplicate !== 'boolean') s.worldbookSkipDuplicate = false;
    if (!s.drawerFilters || typeof s.drawerFilters !== 'object') {
        s.drawerFilters = { ...defaultSettings.drawerFilters };
    }
    const df = s.drawerFilters;
    if (!['safe', 'all', 'r18'].includes(df.mode)) df.mode = 'safe';
    if (!['date_d', 'popular_d'].includes(df.order)) df.order = 'date_d';
    if (!['all', 'hide_ai', 'only_ai'].includes(df.aiFilter)) df.aiFilter = 'all';
    if (typeof df.hideManga !== 'boolean') df.hideManga = false;
    if (typeof df.hideUgoira !== 'boolean') df.hideUgoira = false;
    if (typeof df.qualityBoost !== 'boolean') df.qualityBoost = true;
    if (!['500users入り', '1000users入り', '5000users入り', '10000users入り'].includes(df.qualityThreshold)) {
        df.qualityThreshold = '1000users入り';
    }
    if (!Number.isFinite(Number(df.minLikes)) || Number(df.minLikes) < 0) {
        df.minLikes = 0;
    } else {
        df.minLikes = Math.min(1000000, Math.floor(Number(df.minLikes)));
    }
    if (typeof s.scenePurify !== 'boolean') s.scenePurify = true;
    if (!['s_tag', 's_tag_full'].includes(s.searchMode)) s.searchMode = 's_tag';
    if (typeof s.blurMask !== 'boolean') s.blurMask = false;
    if (typeof s.randomMultiPage !== 'boolean') s.randomMultiPage = true;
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
    if (!Number.isFinite(Number(s.promptTagCount)) || Number(s.promptTagCount) < 1) {
        s.promptTagCount = 1;
    } else {
        s.promptTagCount = Math.min(5, Math.floor(Number(s.promptTagCount)));
    }
    if (!['end', 'inline', 'mixed'].includes(s.promptTagPlacement)) {
        s.promptTagPlacement = 'end';
    }
    if (
        typeof s.promptTemplate !== 'string'
        || !s.promptTemplate.trim()
        || (s.promptTemplate.startsWith('[配图规则]') && s.promptTemplate.includes('每组输出 3~6 个词'))
    ) {
        s.promptTemplate = buildDefaultPromptTemplate(s.promptTagCount, s.promptTagPlacement);
    }
    if (typeof s.blockedTags !== 'string') s.blockedTags = defaultSettings.blockedTags;
    if (!Array.isArray(s.blockedUsers)) s.blockedUsers = [];
    if (!s.characterTags || typeof s.characterTags !== 'object') s.characterTags = {};
    if (!Array.isArray(s.savedBookmarkTags)) s.savedBookmarkTags = [];
    return s;
}

export function getDrawerFilters() {
    return getSettings().drawerFilters;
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

export function getApiBase() {
    const raw = String(getSettings().proxyBaseUrl || '').trim().replace(/\/+$/, '');
    if (!raw) return API_BASE;
    return raw;
}

export function proxyImg(url) {
    if (!url) return '';
    return `${getApiBase()}/img?url=${encodeURIComponent(url)}`;
}

export function normalizeSearchWord(rawTags) {
    return String(rawTags || '')
        .split(/[,，、|]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12)
        .join(' ');
}

export function extractLastPicTrigger(rawText) {
    if (!rawText) return null;
    PIC_TAG_REGEX.lastIndex = 0;
    let match;
    let last = null;
    while ((match = PIC_TAG_REGEX.exec(rawText)) !== null) {
        const tagKind = String(match[1] || 'pic').toLowerCase();
        const rawTags = String(match[2] || '').trim();
        if (!rawTags) continue;
        last = {
            rawTags,
            isScene: tagKind === 'pic-bg',
            isCg: tagKind === 'pic-cg',
        };
    }
    return last;
}

export function extractLastPicTags(rawText) {
    return extractLastPicTrigger(rawText)?.rawTags || '';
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
    textEl.querySelectorAll('pic, pic-bg, pic-cg').forEach((el) => {
        if (el.childNodes.length > 0) {
            el.before(...el.childNodes);
        }
        el.remove();
    });
    if (textEl.innerHTML.includes('&lt;pic')) {
        textEl.innerHTML = textEl.innerHTML.replace(/&lt;pic(?:-bg|-cg)?\s+tags\s*=[\s\S]*?\/?&gt;/gi, '');
    }
}

export function isArtistBlocked(userId) {
    const uid = String(userId || '').trim();
    if (!uid) return false;
    return (getSettings().blockedUsers || []).some(
        (u) => (typeof u === 'object' && u ? String(u.id) : String(u)) === uid,
    );
}

export function getSlotKey(messageId, slotIndex = 0) {
    return slotIndex > 0 ? `${messageId}:${slotIndex}` : messageId;
}

export function getSavedSlotIllust(message, slotIndex = 0) {
    if (!message?.extra) return null;
    if (Array.isArray(message.extra.pixiv_illusts) && message.extra.pixiv_illusts[slotIndex]) {
        return message.extra.pixiv_illusts[slotIndex];
    }
    return slotIndex === 0 ? (message.extra.pixiv_illust || null) : null;
}
