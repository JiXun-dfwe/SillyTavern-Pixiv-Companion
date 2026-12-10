import { eventSource, event_types } from '../../../../script.js';
import { registerActionHandlers } from './src/actions.js';
import { refreshAccountStatus, syncCookieToServer } from './src/api.js';
import {
    clearMessageSlotCache,
    loadIllustForMessage,
    registerCardHandlers,
    restoreAllMessagesInChat,
    stepMessageHistory,
} from './src/card.js';
import {
    buildGalleryDrawer,
    openArtistInDrawer,
    openRecommendInDrawer,
    registerDrawerHandlers,
    searchTagInDrawer,
    syncFollowTabWord,
    toggleBlockArtist,
} from './src/drawer.js';
import { registerLightboxHandlers } from './src/lightbox.js';
import {
    buildSettingsUI,
    renderBlockedUsersUI,
    simulateAiMessage,
} from './src/settings.js';
import {
    getCharacterPrefixTags,
    messageHistoryMap,
    messageIllustMap,
    runtimeFlags,
    syncExtensionPrompt,
} from './src/state.js';
import { stripWorldbookPixivTagsFromPrompt } from './src/worldbook.js';

registerActionHandlers({
    searchTagInDrawer,
});

registerLightboxHandlers({
    loadIllustForMessage,
    stepMessageHistory,
    openArtistInDrawer,
    openRecommendInDrawer,
    toggleBlockArtist,
});

registerCardHandlers({
    syncFollowTabWord,
    simulateAiMessage,
});

registerDrawerHandlers({
    renderBlockedUsersUI,
});

jQuery(async () => {
    buildSettingsUI();
    buildGalleryDrawer();
    syncExtensionPrompt();
    await syncCookieToServer();
    await refreshAccountStatus(false);

    setTimeout(() => restoreAllMessagesInChat(), 150);

    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (messageId) => {
        loadIllustForMessage(messageId, false);
    });

    eventSource.on(event_types.MESSAGE_UPDATED, (messageId) => {
        loadIllustForMessage(messageId, false);
    });

    if (event_types.MESSAGE_SWIPED) {
        eventSource.on(event_types.MESSAGE_SWIPED, (messageId) => {
            clearMessageSlotCache(messageId);
            const ctx = window.SillyTavern?.getContext?.();
            const msg = ctx?.chat?.[messageId];
            const mesEl = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
            const domText = mesEl?.querySelector('.mes_text')?.textContent?.trim() || '';
            if (!msg || msg.is_user || msg.is_system) return;
            if (domText === '...' && !msg.extra?.pixiv_illust && !msg.extra?.pixiv_illusts?.length) return;
            loadIllustForMessage(messageId, false);
        });
    }

    if (event_types.APP_READY) {
        eventSource.on(event_types.APP_READY, () => {
            syncExtensionPrompt();
        });
    }

    if (event_types.GENERATION_STARTED) {
        eventSource.on(event_types.GENERATION_STARTED, () => {
            syncExtensionPrompt();
        });
    }

    if (event_types.CHAT_COMPLETION_PROMPT_READY) {
        eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, (generateData) => {
            stripWorldbookPixivTagsFromPrompt(generateData);
        });
    }

    eventSource.on(event_types.CHAT_CHANGED, () => {
        syncExtensionPrompt();
        messageIllustMap.clear();
        messageHistoryMap.clear();
        runtimeFlags.lastWorldbookTags = '';
        const charInput = document.getElementById('pixiv-setting-char-tags');
        if (charInput) charInput.value = getCharacterPrefixTags();
        setTimeout(() => restoreAllMessagesInChat(), 80);
    });
});
