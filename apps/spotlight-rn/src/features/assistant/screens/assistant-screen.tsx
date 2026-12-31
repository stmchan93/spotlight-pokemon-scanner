import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { ClockRotateRight } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  AssistantCardRef,
  AssistantContextSource,
  AssistantFeedbackInput,
  AssistantMessage,
  AssistantMessageOrigin,
  AssistantPageContext,
  AssistantProposedAction,
  AssistantSetRef,
  AssistantThreadSummary,
  CardGame,
} from '@spotlight/api-client';
import {
  Button,
  GlassNavBubble,
  GlassNavPill,
  InlineLoader,
  StateCard,
  Text,
  Toast,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { EkalightMark } from '@/components/ekalight-mark';
import { hasAiConsent, loadAiConsent, requestAiConsent } from '@/features/assistant/ai-consent';
import {
  refreshAfterExecutedAdd,
  runAssistantAction,
  undoExecutedAdd,
} from '@/features/assistant/assistant-action-runner';
import {
  assistantCardContextLine,
  assistantGreeting,
  assistantPagePrompts,
  assistantScanTrayPrompts,
  assistantStarterPrompts,
} from '@/features/assistant/assistant-prompts';
import { assistantPageKey } from '@/features/assistant/page-context/assistant-page-context';
import {
  readThreadPageKey,
  rememberThreadPageKey,
} from '@/features/assistant/page-context/assistant-page-persistence';
import {
  assistantPhotoCardsLabel,
  assistantPhotoSelectedCard,
  cropAssistantPhoto,
  deleteAssistantPhoto,
  identifyAssistantPhoto,
  identifyAssistantPhotoCards,
  pickAssistantPhoto,
  prepareFullAssistantPhoto,
  type AssistantPhotoAttachment,
  type AssistantPhotoCard,
  type AssistantPhotoSource,
} from '@/features/assistant/assistant-photo-scan';
import { assistantPrintingChoiceMessage } from '@/features/assistant/assistant-printing-choice';
import type { AssistantActionUiState } from '@/features/assistant/components/assistant-action-card';
import { AssistantComposer } from '@/features/assistant/components/assistant-composer';
import {
  AssistantPhotoBubblePlaceholder,
  AssistantPhotoBubbleThumb,
  AssistantPhotoChip,
} from '@/features/assistant/components/assistant-photo-attachment';
import { AssistantPhotoCardsSheet } from '@/features/assistant/components/assistant-photo-cards-sheet';
import { AssistantPhotoMatchSheet } from '@/features/assistant/components/assistant-photo-match-sheet';
import {
  AssistantMessageBubble,
  UserBubble,
  assistantRowEntering,
} from '@/features/assistant/components/assistant-message-bubble';
import { AssistantPromptChips } from '@/features/assistant/components/assistant-prompt-chips';
import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { AssistantThreadList } from '@/features/assistant/components/assistant-thread-list';
import {
  assistantErrorCopy,
  useAssistantChat,
  type AssistantPendingQuestion,
} from '@/features/assistant/use-assistant-chat';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { isPastFreePhotos } from '@/features/monetization/pro-gates';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { ASSISTANT_TRAY_VIEW, getScanTrayAssistantBridge } from '@/features/scanner/scan-tray-assistant-bridge';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useReportWhenFocused, useScreenOpened } from '@/lib/observability/use-focused-reports';
import { useKeyboardVisible } from '@/lib/use-keyboard-visible';
import { useSheetKeyboardInset } from '@/lib/use-sheet-keyboard-inset';
import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

const MAX_QUESTION_LENGTH = 1000;
// The purple Ekalight mark on a new chat (Figma 6502:16508: 52x48, Color/purple/500).
const INTRO_MARK_WIDTH = 52;
const INTRO_MARK_HEIGHT = 48;
// Mark + greeting sit 80pt under the toolbar (Figma 6607:11777); the list adds spacing.sm.
const INTRO_TOP_OFFSET = 80 - spacing.sm;
const COPIED_TOAST_MS = 1500;
/** Replies with more action cards than this skip the entrance animation. */
const MAX_ANIMATED_ACTIONS = 3;
const REVEAL_FALLBACK_MS = 400;

export type AssistantScreenProps = {
  source: AssistantContextSource;
  /** Scanner tray card ids, sent as context with the first question. */
  cardIds?: string[];
  /** The opening screen's game; the server scopes market-wide rankings to it. */
  game?: CardGame | null;
  initialThreadId?: string | null;
  /** Sent once as the first question of a fresh chat (search's "Ask Ekalight" row). */
  initialPrompt?: string | null;
  /** Who wrote `initialPrompt`: the user (search) or the app (the grading button). Default typed. */
  initialPromptOrigin?: AssistantMessageOrigin;
  onBack: () => void;
  onOpenCard: (cardId: string) => void;
  /** A set tile under a set-level answer: that set's page. */
  onOpenSet?: (set: AssistantSetRef) => void;
  /** "View all N" under a Watchlist preview. */
  onOpenWatchlist?: () => void;
  /**
   * The page the Chat pill opened the chat from: rides every turn as
   * `context.page`, shapes the starter chips, and
   * decides whether to continue the latest chat (same page) or start fresh.
   */
  page?: AssistantPageContext | null;
  /**
   * `sheet` (the app's route): a native form sheet — no status bar above it, the
   * grabber in the top margin, and the sheet's own swipe down closes it.
   * `page` (dev screenshots, tests): a full-screen page under the status bar.
   * `tab` (the CHAT bottom tab): `page` with no close button.
   */
  presentation?: 'sheet' | 'page' | 'tab';
  /** Sign-in for a guest's gated action; the sheet route closes itself first. */
  onOpenLogin?: () => void;
};

type ChatRow =
  | { kind: 'message'; key: string; message: AssistantMessage }
  | { kind: 'pending'; key: string; pending: AssistantPendingQuestion };

/** The uploaded photo on disk (the whole photo, downscaled). */
type ComposerPhotoFile = { uri: string; width: number; height: number };

/** A photo in the composer: being identified, failed, or its cards matched (top 10 each, one picked). */
type ComposerPhoto =
  | { status: 'identifying'; photoUri: string; file: ComposerPhotoFile }
  | { status: 'failed'; photoUri: string; file: ComposerPhotoFile }
  | { status: 'ready'; photoUri: string; file: ComposerPhotoFile; cards: AssistantPhotoCard[] };

/** The question a photo sent with no text asks. */
export const PHOTO_ONLY_QUESTION = 'What cards are in this photo?';

/** What the next content-size change should do with the scroll position. */
type ScrollIntent = 'none' | 'end' | 'jump' | 'reply';

/** The daily cap's message (no paywall): "You've used today's 10 questions. Try again tomorrow." */
export function assistantLimitCopy(limit: number, resetsAt: string | null): string {
  return `You've used today's ${limit} ${limit === 1 ? 'question' : 'questions'}. Try again ${resetTimeLabel(resetsAt)}.`;
}

/**
 * The cap resets at the user's own midnight (the app sends its timezone; backend
 * client_day.py), so it reads "tomorrow". A reset at any other local time (an older
 * server still on UTC) keeps the clock time.
 */
export function resetTimeLabel(resetsAt: string | null): string {
  const date = resetsAt ? new Date(resetsAt) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return 'tomorrow';
  }
  if (date.getHours() === 0 && date.getMinutes() === 0) {
    return 'tomorrow';
  }
  return `at ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export function AssistantScreen({
  source,
  cardIds = [],
  game = null,
  initialThreadId = null,
  initialPrompt = null,
  initialPromptOrigin = 'typed',
  onBack,
  onOpenCard,
  onOpenSet,
  onOpenWatchlist,
  page = null,
  presentation = 'page',
  onOpenLogin,
}: AssistantScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useKeyboardVisible();
  const services = useAppServices();
  const { sessionOwnerKey, spotlightRepository: repository } = services;
  const { ensureGuestSession, isGuest, openLogin: pushLogin } = useGuestGate();
  const openLogin = onOpenLogin ?? pushLogin;
  const isSheet = presentation === 'sheet';
  const sheetKeyboardManaged = isSheet && Platform.OS === 'ios';
  const sheetKeyboardInset = useSheetKeyboardInset(sheetKeyboardManaged);
  const { currentUser, getAccessToken } = useAuth();

  // The page rides every turn in the background; no "Looking at" chip (owner, 2026-11-29).
  const activePage = page;
  const pageKey = page ? assistantPageKey(page) : null;
  const pageJson = activePage ? JSON.stringify(activePage) : '';
  const context = useMemo(
    () => ({
      source,
      ...(cardIds.length > 0 ? { cardIds } : {}),
      ...(game ? { game } : {}),
      ...(activePage ? { page: activePage } : {}),
    }),
    // cardIds / page are fresh per render from the route; key on their contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- content-keyed
    [source, cardIds.join(','), game, pageJson],
  );
  const ensureIdentity = useCallback(async () => {
    // A guest has no user until the first authed action; asking IS that action.
    if (isGuest) {
      return (await ensureGuestSession()) != null;
    }
    return true;
  }, [ensureGuestSession, isGuest]);

  // A chat opened from the scanner sends the live tray's rows every turn, so
  // the assistant can propose tray actions (add / swap / remove) against them.
  const getTrayRows = useCallback(
    () => (source === 'scanner' ? getScanTrayAssistantBridge()?.rows() ?? null : null),
    [source],
  );
  const chat = useAssistantChat({
    repository,
    context,
    initialThreadId,
    ensureIdentity,
    getTrayRows,
    // Don't read usage for a not-yet-minted guest: there is no identity yet.
    canReadOnOpen: !isGuest || Boolean(getAccessToken()),
  });

  // Guests keep their own flow (chat is sign-in only).
  const needsAiConsent = useCallback(() => !isGuest && !hasAiConsent(sessionOwnerKey), [isGuest, sessionOwnerKey]);
  const [consentLoaded, setConsentLoaded] = useState(() => !needsAiConsent());
  useEffect(() => {
    let cancelled = false;
    void loadAiConsent(sessionOwnerKey).then(() => {
      if (!cancelled) {
        setConsentLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionOwnerKey]);

  const [draft, setDraft] = useState('');
  const [photo, setPhoto] = useState<ComposerPhoto | null>(null);
  const photoRef = useRef(photo);
  photoRef.current = photo;
  // Which photo card's alternates the match sheet shows (null = closed).
  const [editingCardIndex, setEditingCardIndex] = useState<number | null>(null);
  const [cardsSheetVisible, setCardsSheetVisible] = useState(false);
  const editingCard = photo?.status === 'ready' && editingCardIndex != null
    ? photo.cards[editingCardIndex] ?? null
    : null;
  // Every chat-photo crop this screen wrote; all deleted when it closes.
  const photoFilesRef = useRef(new Set<string>());
  // Only the newest pick's identification may land.
  const photoRunRef = useRef(0);
  useEffect(() => {
    const files = photoFilesRef.current;
    return () => {
      photoRunRef.current += 1;
      files.forEach((uri) => deleteAssistantPhoto(uri));
      files.clear();
    };
  }, []);
  const [view, setView] = useState<'chat' | 'history'>('chat');
  const [threads, setThreads] = useState<AssistantThreadSummary[]>([]);
  const [threadsStatus, setThreadsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [actionStates, setActionStates] = useState<Record<string, AssistantActionUiState>>({});
  const [copiedVisible, setCopiedVisible] = useState(false);
  // A loaded history is hidden for the frame between its first paint (at the
  // top) and the jump to its end, so opening a chat never visibly scrolls.
  const [awaitingJump, setAwaitingJump] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const scrollIntentRef = useRef<ScrollIntent>('none');
  const viewportHeightRef = useRef(0);
  const rowOffsetsRef = useRef(new Map<string, { y: number; height: number }>());

  // On focus, not mount: the tab pager mounts this page before it is visited.
  useScreenOpened(() => {
    // The Chat pill logs its own open (with the page kind).
    if (!page) {
      capturePostHogEvent(AnalyticsEvent.assistantOpened, { source });
    }
  });

  // Chat is sign-in only (owner, 2026-12-01: guests get 0 questions a day). A guest sees
  // the sign-in card on open, before any guest identity is minted; a server that still
  // gives guests questions (usage.limit > 0) keeps the composer.
  const guestBlocked = isGuest && (chat.usage == null || chat.usage.limit === 0);
  const limitReached = chat.isLimitReached || guestBlocked;
  const isGuestLimited = (chat.isLimitReached && (chat.usage?.isGuest ?? isGuest)) || guestBlocked;
  // Ekalight Pro: a signed-in user's limit is the free tier's (server says so,
  // or the paywall flag is on and they aren't Pro) → the paywall is the way on.
  // Never while the server's paywall flag is off: no Pro UI at all then.
  const {
    gateActive: proGateActive,
    isPro,
    limits: proLimits,
    noteWouldHit,
    openGate: openProGate,
    paywallEnabled,
    refresh: refreshPro,
    serverPro,
    usage: proUsage,
  } = useProGate();
  const proLimited =
    chat.isLimitReached && !isGuestLimited && paywallEnabled && !isPro && (chat.limitPaywall || proGateActive);
  // Out of free questions: the composer stays, and asking opens the paywall. The limit
  // card is only for limits Pro can't lift (and guests).
  // Just bought: the server is still catching up, so the old free count doesn't block either.
  const composerBlocked = limitReached && !proLimited && !(isPro && !serverPro);
  // Only the last question is announced (owner, 2026-12-30), never a running count.
  const lastQuestionLeft = !limitReached && !isPro && chat.usage?.limit != null && chat.usage.remainingToday === 1;
  // Bought Pro: read the Pro count once the server knows.
  const refreshChatUsage = chat.refreshUsage;
  const wasProRef = useRef(serverPro);
  useEffect(() => {
    if (serverPro && !wasProRef.current) {
      void refreshChatUsage();
    }
    wasProRef.current = serverPro;
  }, [refreshChatUsage, serverPro]);
  // A question the server refused opens the paywall as soon as we know it is the free
  // limit (the entitlement can answer after the chat does).
  const [paywallDue, setPaywallDue] = useState(false);
  useEffect(() => {
    if (paywallDue && proLimited) {
      setPaywallDue(false);
      Keyboard.dismiss();
      openProGate('chat_limit');
    }
  }, [openProGate, paywallDue, proLimited]);
  // The composer's photo behind the last question, to give back if it is refused.
  const lastSentPhotoRef = useRef<ComposerPhoto | null>(null);
  // Paywall off: the first question past the free daily count, once per screen.
  const freeChatPerDay = proLimits?.chatPerDay ?? null;
  const usedToday = chat.usage?.usedToday ?? null;
  useReportWhenFocused(
    freeChatPerDay != null && usedToday != null && usedToday > freeChatPerDay,
    () => noteWouldHit('chat_limit', { used_today: usedToday ?? 0, free_per_day: freeChatPerDay ?? 0 }),
  );
  useReportWhenFocused(chat.isLimitReached, () => {
    capturePostHogEvent(AnalyticsEvent.assistantLimitHit, { is_guest: chat.usage?.isGuest ?? isGuest });
  });

  // ---- Scroll: the newest exchange stays in view without fighting the reader.
  useEffect(() => {
    // A loaded history lands at its end with no visible scroll.
    if (!chat.isLoadingThread && chat.messages.length > 0 && chat.lastReplyId == null) {
      scrollIntentRef.current = 'jump';
      setAwaitingJump(true);
    }
    // Only a load completing (not every new message) should jump.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.isLoadingThread]);

  useEffect(() => {
    if (chat.lastReplyId) {
      scrollIntentRef.current = 'reply';
    }
  }, [chat.lastReplyId]);

  useEffect(() => {
    if (chat.pending) {
      scrollIntentRef.current = 'end';
    }
  }, [chat.pending]);

  const scrollToEnd = useCallback((animated: boolean) => {
    scrollRef.current?.scrollToEnd({ animated });
  }, []);

  useEffect(() => {
    if (keyboardVisible) {
      // The keyboard shortens the list without changing its content.
      requestAnimationFrame(() => scrollToEnd(true));
    }
  }, [keyboardVisible, scrollToEnd]);

  /**
   * Runs the pending scroll intent once the layout it needs exists. Called from
   * both the content-size change and the reply row's own layout, because either
   * can land first; a 'reply' intent waits until the reply has been measured.
   */
  const applyScrollIntent = useCallback(() => {
    const intent = scrollIntentRef.current;
    if (intent === 'none') {
      return;
    }
    if (intent === 'reply' && chat.lastReplyId) {
      const reply = rowOffsetsRef.current.get(chat.lastReplyId);
      if (!reply) {
        return;
      }
      scrollIntentRef.current = 'none';
      // A reply taller than the screen is read from its top, like Claude/ChatGPT:
      // park the question at the top instead of dropping the reader at the end.
      const viewport = viewportHeightRef.current;
      if (viewport > 0 && reply.height > viewport - spacing.xxxl) {
        const question = chat.messages[chat.messages.length - 2];
        const questionRow = question ? rowOffsetsRef.current.get(question.id) : undefined;
        const top = Math.max(0, (questionRow?.y ?? reply.y) - spacing.sm);
        scrollRef.current?.scrollTo({ animated: true, y: top });
        return;
      }
      scrollToEnd(true);
      return;
    }
    scrollIntentRef.current = 'none';
    scrollToEnd(intent !== 'jump');
    if (intent === 'jump') {
      requestAnimationFrame(() => setAwaitingJump(false));
    }
  }, [chat.lastReplyId, chat.messages, scrollToEnd]);

  useEffect(() => {
    if (!awaitingJump) {
      return undefined;
    }
    // Never leave a chat invisible if no content-size change arrives.
    const timer = setTimeout(() => setAwaitingJump(false), REVEAL_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [awaitingJump]);

  const recordRowLayout = useCallback((key: string, event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    rowOffsetsRef.current.set(key, { y, height });
    if (key === chat.lastReplyId) {
      applyScrollIntent();
    }
  }, [applyScrollIntent, chat.lastReplyId]);

  /** No card edge found (or an older backend): read the photo as one card filling the frame. */
  const identifyAsOneCard = useCallback(async (file: ComposerPhotoFile): Promise<AssistantPhotoCard[]> => {
    const cropped = await cropAssistantPhoto({ kind: 'picked', ...file });
    if (!cropped) {
      return [];
    }
    try {
      const candidates = await identifyAssistantPhoto(repository, cropped, game);
      return candidates.length > 0 ? [{ box: [0, 0, 1, 1], candidates, selectedCardId: candidates[0].cardId }] : [];
    } finally {
      deleteAssistantPhoto(cropped);
    }
  }, [game, repository]);

  const identifyPhoto = useCallback(async (file: ComposerPhotoFile) => {
    const run = ++photoRunRef.current;
    const photoUri = file.uri;
    setPhoto({ status: 'identifying', photoUri, file });
    const found = (async (): Promise<AssistantPhotoCard[]> => {
      try {
        const cards = await identifyAssistantPhotoCards(repository, file, game).catch(() => null);
        // Null = no card edge found (or an older backend): one card filling the frame.
        return cards ?? await identifyAsOneCard(file);
      } catch {
        return [];
      }
    })();
    const cards = await found;
    capturePostHogEvent(AnalyticsEvent.assistantPhotoIdentified, { source, card_count: cards.length });
    // The server just counted this photo: the next one may need Pro.
    void refreshPro();
    if (run === photoRunRef.current) {
      setPhoto(cards.length > 0 ? { status: 'ready', photoUri, file, cards } : { status: 'failed', photoUri, file });
    }
  }, [game, identifyAsOneCard, refreshPro, repository, source]);

  const discardComposerPhoto = useCallback((current: ComposerPhoto | null) => {
    photoRunRef.current += 1;
    if (current) {
      photoFilesRef.current.delete(current.photoUri);
      deleteAssistantPhoto(current.photoUri);
    }
  }, []);

  const photosNeedPro = proGateActive && isPastFreePhotos(proUsage?.photosToday, proLimits?.photosPerDay);
  const handleAttachPhoto = useCallback(async (photoSource: AssistantPhotoSource) => {
    if (photosNeedPro) {
      openProGate('chat_photos');
      return;
    }
    // Asked before the picker opens: a picked photo uploads straight away.
    if (needsAiConsent() && !(await requestAiConsent(sessionOwnerKey))) {
      return;
    }
    try {
      const picked = await pickAssistantPhoto(photoSource);
      if (picked.kind === 'unavailable') {
        Alert.alert('Update needed', 'Adding a photo needs the latest app version.');
        return;
      }
      if (picked.kind === 'denied') {
        Alert.alert(
          photoSource === 'camera' ? 'Camera access needed' : 'Photos access needed',
          photoSource === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to choose a picture.',
        );
        return;
      }
      if (picked.kind !== 'picked') {
        return;
      }
      const file = await prepareFullAssistantPhoto(picked);
      // The picker's own copy is a cache file; only the downscaled one is kept.
      deleteAssistantPhoto(picked.uri);
      if (!file) {
        Alert.alert('Photo failed', 'Could not read that photo. Please try another.');
        return;
      }
      photoFilesRef.current.add(file.uri);
      // A new photo replaces the one in the composer.
      discardComposerPhoto(photoRef.current);
      capturePostHogEvent(AnalyticsEvent.assistantPhotoAttached, { source, photo_source: photoSource });
      await identifyPhoto(file);
    } catch {
      Alert.alert('Photo failed', 'Could not open the camera or your photos. Please try again.');
    }
  }, [discardComposerPhoto, identifyPhoto, needsAiConsent, openProGate, photosNeedPro, sessionOwnerKey, source]);

  const handleRemovePhoto = useCallback(() => {
    discardComposerPhoto(photo);
    setPhoto(null);
    setEditingCardIndex(null);
    setCardsSheetVisible(false);
  }, [discardComposerPhoto, photo]);

  const handleRemovePhotoCard = useCallback((index: number) => {
    const remaining = photo?.status === 'ready' ? photo.cards.filter((_, i) => i !== index) : [];
    if (remaining.length === 0) {
      handleRemovePhoto();
      return;
    }
    setPhoto((current) => (current?.status === 'ready' ? { ...current, cards: remaining } : current));
  }, [handleRemovePhoto, photo]);

  // The newest handleSend: the chat can change while the AI permission prompt is up.
  const handleSendRef = useRef<(text: string, origin?: AssistantMessageOrigin) => Promise<void>>(async () => undefined);
  const handleSend = useCallback(async (text: string, origin: AssistantMessageOrigin = 'typed') => {
    // A photo sent on its own asks what's in it.
    // Nothing sends until the photo's cards are found (owner 2026-12-07).
    const typed = text.trim();
    const question = typed || (photo?.status === 'ready' ? PHOTO_ONLY_QUESTION : '');
    // The photo-only question is the app's words, not the user's.
    const questionOrigin: AssistantMessageOrigin = typed ? origin : 'app_prompt';
    if (!question || chat.pending?.status === 'sending' || composerBlocked || photo?.status === 'identifying') {
      return;
    }
    if (proLimited) {
      // The question waits in the composer, ready to send after buying.
      setDraft(question);
      Keyboard.dismiss();
      openProGate('chat_limit');
      return;
    }
    if (needsAiConsent()) {
      if (await requestAiConsent(sessionOwnerKey)) {
        await handleSendRef.current(text, origin);
      } else {
        // A question from a chip or search waits in the composer.
        setDraft((current) => current || typed);
      }
      return;
    }
    const toAttachment = (photoUri: string, cards: AssistantPhotoCard[]): AssistantPhotoAttachment => ({
      photoUri,
      cardIds: [...new Set(cards.map((card) => assistantPhotoSelectedCard(card).cardId))],
      label: assistantPhotoCardsLabel(cards),
    });
    const sentPhoto = photo?.status === 'ready' && photo.cards.length > 0 ? photo : null;
    const attachment: AssistantPhotoAttachment | undefined = sentPhoto
      ? toAttachment(sentPhoto.photoUri, sentPhoto.cards)
      : undefined;
    setDraft('');
    setPaywallDue(false);
    lastSentPhotoRef.current = sentPhoto;
    if (attachment) {
      // The file now belongs to the sent bubble.
      setPhoto(null);
    } else if (photo) {
      handleRemovePhoto();
    }
    capturePostHogEvent(AnalyticsEvent.assistantQuestionSent, {
      source,
      origin: questionOrigin,
      ...(attachment ? { photo: true, photo_card_count: attachment.cardIds.length } : {}),
      ...(activePage ? { page_kind: activePage.kind } : {}),
    });
    if (chat.threadId == null) {
      startedBlankRef.current = true;
    }
    const outcome = await chat.send(question.slice(0, MAX_QUESTION_LENGTH), {
      origin: questionOrigin,
      ...(attachment ? { attachment } : {}),
    });
    if (outcome === 'limit') {
      // Not answered and not charged: give the words (and the photo) back.
      setDraft(question);
      if (sentPhoto) {
        setPhoto(sentPhoto);
      }
      setPaywallDue(true);
    }
  }, [activePage, chat, composerBlocked, handleRemovePhoto, needsAiConsent, openProGate, photo, proLimited, sessionOwnerKey, source]);
  handleSendRef.current = handleSend;

  const handleRetry = useCallback(async () => {
    if (needsAiConsent() && !(await requestAiConsent(sessionOwnerKey))) {
      return;
    }
    const question = chat.pending?.text ?? '';
    const hadPhoto = chat.pending?.attachment != null;
    if ((await chat.retry()) === 'limit') {
      setDraft((current) => current || question);
      const sentPhoto = lastSentPhotoRef.current;
      if (hadPhoto && sentPhoto) {
        setPhoto((current) => current ?? sentPhoto);
      }
      setPaywallDue(true);
    }
  }, [chat, needsAiConsent, sessionOwnerKey]);

  // A tapped candidate printing: ask for the add/update of exactly that card, or (intent "pick")
  // name it so the pending question carries on for it.
  const handlePickCard = useCallback(async (card: AssistantCardRef, message: AssistantMessage) => {
    if (!message.choice || chat.pending?.status === 'sending' || composerBlocked) {
      return;
    }
    if (proLimited) {
      openProGate('chat_limit');
      return;
    }
    if (needsAiConsent() && !(await requestAiConsent(sessionOwnerKey))) {
      return;
    }
    void Haptics.selectionAsync().catch(() => undefined);
    capturePostHogEvent(AnalyticsEvent.assistantQuestionSent, { source, origin: 'app_prompt' });
    const outcome = await chat.send(assistantPrintingChoiceMessage(message.choice, card).slice(0, MAX_QUESTION_LENGTH), {
      cardIds: [card.cardId],
      origin: 'app_prompt',
    });
    if (outcome === 'limit') {
      setPaywallDue(true);
    }
  }, [chat, composerBlocked, needsAiConsent, openProGate, proLimited, sessionOwnerKey, source]);

  const handleCopy = useCallback((text: string) => {
    void Clipboard.setStringAsync(text)
      .then(() => {
        void Haptics.selectionAsync().catch(() => undefined);
        setCopiedVisible(true);
      })
      .catch(() => undefined);
  }, []);

  const loadThreads = useCallback(async () => {
    setThreadsStatus('loading');
    try {
      const page = await repository.listAssistantThreads({ limit: 50 });
      setThreads(page.threads);
      setThreadsStatus('ready');
    } catch {
      setThreadsStatus('error');
    }
  }, [repository]);

  // Reopening the chat continues the latest conversation instead of a blank one.
  // A scanner open with tray cards is a fresh question about those cards.
  const canReadOnOpen = !isGuest || Boolean(getAccessToken());
  const resumeLatest = !initialThreadId && !initialPrompt && !(source === 'scanner' && cardIds.length > 0);
  const ownerKey = currentUser?.id ?? null;
  // A chat STARTED here (first send from a blank chat) is remembered as this page's.
  const startedBlankRef = useRef(false);
  useEffect(() => {
    if (chat.threadId == null) {
      return;
    }
    if (startedBlankRef.current && pageKey && ownerKey) {
      void rememberThreadPageKey(ownerKey, chat.threadId, pageKey);
    }
    startedBlankRef.current = false;
  }, [chat.threadId, ownerKey, pageKey]);
  useEffect(() => {
    if (!canReadOnOpen) {
      return;
    }
    let cancelled = false;
    void (async () => {
      setThreadsStatus('loading');
      try {
        const listed = await repository.listAssistantThreads({ limit: 50 });
        if (cancelled) {
          return;
        }
        const latest = listed.threads[0];
        // From the Chat pill: continue the latest chat only if it was
        // started on this same page; any other page gets a fresh chat.
        const continueLatest = Boolean(
          resumeLatest &&
            latest &&
            (!pageKey || !ownerKey || (await readThreadPageKey(ownerKey, latest.id)) === pageKey),
        );
        if (cancelled) {
          return;
        }
        setThreads(listed.threads);
        setThreadsStatus('ready');
        if (continueLatest && latest) {
          void chat.openThread(latest.id);
        }
      } catch {
        if (!cancelled) {
          setThreadsStatus('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount only: later thread switches go through openThread.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A question asked from search: send it once on open (over the limit, it waits in the composer).
  const promptSentRef = useRef(false);
  useEffect(() => {
    const question = initialPrompt?.trim();
    if (!question || promptSentRef.current || chat.isLoadingThread) {
      return;
    }
    // About to ask for AI permission: wait for the usage read, so someone out of
    // questions gets the paywall and not the prompt.
    if (needsAiConsent() && (!consentLoaded || !chat.usageChecked)) {
      return;
    }
    promptSentRef.current = true;
    if (composerBlocked) {
      setDraft(question);
      setPaywallDue(true);
      return;
    }
    void handleSend(question, initialPromptOrigin);
  }, [
    composerBlocked, chat.isLoadingThread, chat.usageChecked, consentLoaded, handleSend, initialPrompt,
    initialPromptOrigin, needsAiConsent,
  ]);

  const openHistory = useCallback(() => {
    setView('history');
    void loadThreads();
  }, [loadThreads]);

  const startNewChat = useCallback(() => {
    setView('chat');
    setActionStates({});
    void chat.openThread(null);
  }, [chat]);

  const openSavedThread = useCallback((threadId: string) => {
    setView('chat');
    setActionStates({});
    void chat.openThread(threadId);
  }, [chat]);

  const removeThread = useCallback(async (threadId: string) => {
    const previous = threads;
    setThreads((current) => current.filter((thread) => thread.id !== threadId));
    try {
      await repository.deleteAssistantThread(threadId);
      if (threadId === chat.threadId) {
        void chat.openThread(null);
      }
    } catch {
      setThreads(previous);
      Alert.alert("Couldn't delete that chat", 'Try again in a moment.');
    }
  }, [chat, repository, threads]);

  const deleteThread = useCallback((threadId: string) => {
    Alert.alert('Delete this chat?', "It's removed from your history.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void removeThread(threadId) },
    ]);
  }, [removeThread]);

  const clearAll = useCallback(() => {
    Alert.alert('Clear all chats?', 'This deletes every saved chat with Ekalight.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear all',
        style: 'destructive',
        onPress: () => {
          void repository.deleteAllAssistantThreads()
            .then(() => {
              setThreads([]);
              void chat.openThread(null);
            })
            .catch(() => Alert.alert("Couldn't clear your chats", 'Try again in a moment.'));
        },
      },
    ]);
  }, [chat, repository]);

  const setActionState = useCallback((actionId: string, state: AssistantActionUiState) => {
    setActionStates((current) => ({ ...current, [actionId]: state }));
  }, []);

  const handleConfirmAction = useCallback(async (action: AssistantProposedAction, message: AssistantMessage) => {
    // Guests can't write to a collection anywhere in the app; same gate here.
    if (isGuest) {
      openLogin();
      return;
    }
    setActionState(action.id, { status: 'running' });
    const outcome = await runAssistantAction(action, {
      repository,
      activeCollectionID: services.activeCollectionID,
      inventoryEntriesCache: services.inventoryEntriesCache,
      prependOptimisticInventoryEntry: services.prependOptimisticInventoryEntry,
      removeOptimisticInventoryEntries: services.removeOptimisticInventoryEntries,
      refreshData: services.refreshData,
      watchlistStore: services.watchlistStore,
      cards: message.cards,
    });
    if (outcome.status === 'failed') {
      setActionState(action.id, { status: 'failed', message: outcome.message });
      return;
    }
    setActionState(action.id, { status: 'done', note: outcome.note });
    capturePostHogEvent(AnalyticsEvent.assistantActionConfirmed, { type: action.type });
    // Bookkeeping only — the real write already landed, so a failed record
    // must not read as a failed action.
    void repository.setAssistantActionState(action.id, 'confirmed')
      .then(chat.replaceAction)
      .catch(() => undefined);
  }, [chat.replaceAction, isGuest, openLogin, repository, services, setActionState]);

  // A direct add was written server-side before the reply arrived: refresh the
  // same caches the Confirm path refreshes, once per action.
  const refreshedActionIdsRef = useRef(new Set<string>());
  const refreshData = services.refreshData;
  const watchlistStore = services.watchlistStore;
  // Read at refresh time only (maps a moved/updated holding to its card); not a dependency.
  const inventoryEntriesCacheRef = useRef(services.inventoryEntriesCache);
  inventoryEntriesCacheRef.current = services.inventoryEntriesCache;
  useEffect(() => {
    const reply = chat.messages.find((message) => message.id === chat.lastReplyId);
    for (const action of reply?.actions ?? []) {
      if (action.state === 'done' && !refreshedActionIdsRef.current.has(action.id)) {
        refreshedActionIdsRef.current.add(action.id);
        refreshAfterExecutedAdd(action, { refreshData, watchlistStore, inventoryEntriesCache: inventoryEntriesCacheRef.current });
        capturePostHogEvent(AnalyticsEvent.assistantActionConfirmed, { type: action.type, direct: true });
      }
    }
  }, [chat.lastReplyId, chat.messages, refreshData, watchlistStore]);

  const replaceChatAction = chat.replaceAction;
  const handleUndoAction = useCallback(async (action: AssistantProposedAction) => {
    setActionState(action.id, { status: 'undoing' });
    const outcome = await undoExecutedAdd(action, { repository, refreshData, watchlistStore });
    if (outcome.status === 'failed') {
      setActionState(action.id, { status: 'failed', message: outcome.message });
      return;
    }
    setActionState(action.id, { status: 'undone' });
    replaceChatAction(outcome.action);
    capturePostHogEvent(AnalyticsEvent.assistantActionUndone, { type: action.type });
  }, [refreshData, replaceChatAction, repository, setActionState, watchlistStore]);

  const handleDismissAction = useCallback((action: AssistantProposedAction) => {
    setActionState(action.id, { status: 'dismissed' });
    capturePostHogEvent(AnalyticsEvent.assistantActionDismissed, { type: action.type });
    void repository.setAssistantActionState(action.id, 'dismissed')
      .then(chat.replaceAction)
      .catch(() => undefined);
  }, [chat.replaceAction, repository, setActionState]);

  const setChatFeedback = chat.setFeedback;
  const handleFeedback = useCallback((message: AssistantMessage, input: AssistantFeedbackInput) => {
    capturePostHogEvent(AnalyticsEvent.assistantFeedbackTapped, {
      rating: input.rating ?? 'cleared',
      reason: input.reason ?? null,
    });
    void setChatFeedback(message.id, input);
  }, [setChatFeedback]);

  const rows = useMemo<ChatRow[]>(() => {
    const messageRows: ChatRow[] = chat.messages.map((message) => ({ kind: 'message', key: message.id, message }));
    return chat.pending
      ? [...messageRows, { kind: 'pending', key: `pending-${chat.pending.clientMessageId}`, pending: chat.pending }]
      : messageRows;
  }, [chat.messages, chat.pending]);

  // Follow-ups belong to the conversation's newest reply only, and only while
  // the user can still ask.
  const latestMessage = chat.messages[chat.messages.length - 1];
  const followUps = !chat.pending && !composerBlocked && latestMessage?.role === 'assistant'
    ? latestMessage.suggestions ?? []
    : [];

  const renderRow = (item: ChatRow) => {
    if (item.kind === 'message') {
      const isLatestReply = item.message.id === latestMessage?.id && followUps.length > 0;
      const sentPhoto = item.message.role === 'user' ? chat.attachments[item.message.id] : undefined;
      const bubble = (
        <AssistantMessageBubble
          actionStates={actionStates}
          // A reply with a stack of action cards runs several screens tall; its fade-in is the likely
          // reason the card rail above them went blank (owner 2026-12-07), so it just appears.
          animateEntrance={item.message.id === chat.lastReplyId && item.message.actions.length <= MAX_ANIMATED_ACTIONS}
          footer={isLatestReply ? (
            <AssistantPromptChips
              onSelect={(prompt) => void handleSend(prompt, 'app_prompt')}
              prompts={followUps}
              style={styles.followUps}
              testID="assistant-followups"
              testIDPrefix="assistant-followup"
            />
          ) : null}
          message={item.message}
          onConfirmAction={handleConfirmAction}
          onCopy={handleCopy}
          onDismissAction={handleDismissAction}
          onUndoAction={handleUndoAction}
          onPickCard={item.message.id === latestMessage?.id ? (card, message) => void handlePickCard(card, message) : undefined}
          onFeedback={handleFeedback}
          onOpenCard={onOpenCard}
          onOpenSet={onOpenSet}
          onOpenWatchlist={onOpenWatchlist}
        />
      );
      // The local photo while this screen lives; a reloaded thread only knows one was sent.
      const photoAbove = sentPhoto ? (
        <AssistantPhotoBubbleThumb photoUri={sentPhoto.photoUri} />
      ) : item.message.role === 'user' && (item.message.photoCardCount ?? 0) > 0 ? (
        <AssistantPhotoBubblePlaceholder />
      ) : null;
      return photoAbove ? (
        <View style={styles.photoGroup}>
          {photoAbove}
          {bubble}
        </View>
      ) : bubble;
    }
    const { pending } = item;
    const pendingPhoto = pending.attachment ? (
      <AssistantPhotoBubbleThumb photoUri={pending.attachment.photoUri} />
    ) : null;
    if (pending.status === 'sending') {
      return (
        <View style={styles.pendingGroup}>
          {pendingPhoto}
          <UserBubble animateEntrance testID="assistant-pending-question" text={pending.text} />
          <Animated.View entering={assistantRowEntering}>
            <AssistantThinkingIndicator
              label={
                pending.attachment
                  ? 'Looking at your photo…'
                  : source === 'scanner' && cardIds.length > 0 ? 'Looking at your cards…' : 'Thinking…'
              }
              testID="assistant-sending"
            />
          </Animated.View>
        </View>
      );
    }
    return (
      <View style={styles.photoGroup}>
      {pendingPhoto}
      <UserBubble
        dimmed
        footer={
          <View style={styles.failedRow} testID="assistant-send-failed">
            <Text style={[theme.typography.caption, styles.failedText, { color: theme.colors.dangerStrong }]}>
              {assistantErrorCopy(pending.errorCode)}
            </Text>
            <Button
              label="Retry"
              labelStyleVariant="control"
              onPress={() => void handleRetry()}
              size="xs"
              testID="assistant-retry"
              variant="outline"
            />
          </View>
        }
        testID="assistant-pending-question"
        text={pending.text}
      />
      </View>
    );
  };

  const headerGlyph = {
    color: theme.colors.gray900,
    height: glassNavBubbleGlyphSize,
    strokeWidth: glassNavBubbleGlyphStrokeWidth,
    width: glassNavBubbleGlyphSize,
  };
  // Bubble opens: chips about the page (the scan tray still uses the tray set via source).
  // The tray header's chip: chips about the scanned cards and what the chat can do with them.
  const fromScanTray = source === 'scanner' && cardIds.length > 0 && page?.params.view === ASSISTANT_TRAY_VIEW;
  const starterPrompts = fromScanTray
    ? assistantScanTrayPrompts(cardIds.length)
    : page && cardIds.length === 0
      ? assistantPagePrompts(page)
      : assistantStarterPrompts(cardIds.length, source);
  const greeting = assistantGreeting(currentUser?.displayName, isGuest);
  const cardContextLine = assistantCardContextLine(cardIds.length);
  const isSending = chat.pending?.status === 'sending';
  const hasConversation = rows.length > 0;
  // Starter chips step aside once the user starts typing (Figma 6607:11817).
  const isComposing = keyboardVisible || draft.length > 0;

  // Opening resumes the latest chat: until we know whether there is one, draw
  // nothing rather than flashing the greeting, then a spinner, then the chat
  // (owner, 2026-11-20: "it flickers after I open it").
  const resolvingOpen =
    resumeLatest && canReadOnOpen && !hasConversation && (threadsStatus === 'loading' || chat.isLoadingThread);

  const emptyState = resolvingOpen ? (
    <View testID="assistant-opening" />
  ) : chat.isLoadingThread ? (
    <InlineLoader testID="assistant-thread-loading" />
  ) : chat.threadError ? (
    <StateCard
      actionLabel="Try again"
      actionTestID="assistant-thread-retry"
      message="Check your connection and try again."
      onActionPress={() => void chat.openThread(chat.threadId)}
      testID="assistant-thread-error"
      title="Couldn't load this chat"
    />
  ) : (
    <View style={styles.intro} testID="assistant-intro">
      <View style={styles.introHead}>
        <EkalightMark
          color={theme.colors.purple500}
          height={INTRO_MARK_HEIGHT}
          testID="assistant-intro-mark"
          width={INTRO_MARK_WIDTH}
        />
        <Text style={[theme.typography.titleSmall, styles.centerText]} testID="assistant-greeting">
          {greeting}
        </Text>
        {cardContextLine ? (
          <Text style={[theme.typography.caption, styles.centerText, { color: theme.colors.gray600 }]}>
            {cardContextLine}
          </Text>
        ) : null}
      </View>
      {composerBlocked || isComposing ? null : (
        <AssistantPromptChips
          layout="stack"
          onSelect={(prompt) => void handleSend(prompt, 'app_prompt')}
          prompts={starterPrompts}
          testID="assistant-suggestions"
          testIDPrefix="assistant-suggestion"
        />
      )}
    </View>
  );

  const limitBlock = isGuestLimited ? (
    <StateCard
      actionLabel="Sign in"
      actionTestID="assistant-sign-in"
      message={guestBlocked
        ? 'Sign in to ask Ekalight about your cards.'
        : "You've used today's free question. Sign in to keep asking."}
      onActionPress={openLogin}
      testID="assistant-limit-guest"
      title={guestBlocked ? 'Sign in to ask Ekalight' : 'Sign in to keep asking'}
      variant="muted"
    />
  ) : (
    <StateCard
      message={assistantLimitCopy(chat.usage?.limit ?? 0, chat.usage?.resetsAt ?? null)}
      testID="assistant-limit"
      title="That's all for today"
      variant="muted"
    />
  );

  return (
    <SafeAreaView
      edges={isSheet ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[
        styles.flex,
        isSheet ? styles.sheetTop : null,
        // Not on the KeyboardAvoidingView: a disabled KAV still writes its own paddingBottom (0).
        sheetKeyboardManaged ? { paddingBottom: sheetKeyboardInset } : null,
        { backgroundColor: theme.colors.gray0 },
      ]}
      testID="assistant-root"
    >
      {view === 'history' ? (
        // Figma 6530:16826: back, centred HISTORY, CLEAR ALL.
        <View style={styles.header} testID="assistant-history-header">
          <ChromeBackButton
iosGlyphs="iconoir"
            accessibilityLabel="Back to chat"
            material="frost"
            onPress={() => setView('chat')}
            testID="assistant-back"
          />
          <View pointerEvents="none" style={styles.headerTitle}>
            <Text accessibilityRole="header" style={[theme.typography.titleXsmall, { color: theme.colors.gray900 }]}>
              HISTORY
            </Text>
          </View>
          <GlassNavPill
            accessibilityLabel="Clear all chats"
            disabled={threads.length === 0}
            label="CLEAR ALL"
            onPress={clearAll}
            testID="assistant-threads-clear-all"
          />
        </View>
      ) : (
        // Figma 6502:16506: close left; history + NEW CHAT right. No title, no usage badge.
        <View style={styles.header} testID="assistant-chat-header">
          {presentation === 'tab' ? (
            <View />
          ) : (
            <ChromeBackButton iosGlyphs="iconoir" glyph="close" material="frost" onPress={onBack} testID="assistant-back" />
          )}
          <View style={styles.headerActions}>
            <GlassNavBubble
              accessibilityLabel="Chat history"
              material="frost"
              onPress={openHistory}
              size="medium"
              testID="assistant-open-history"
            >
              <ClockRotateRight {...headerGlyph} />
            </GlassNavBubble>
            <GlassNavPill
              accessibilityLabel="New chat"
              label="NEW CHAT"
              onPress={startNewChat}
              testID="assistant-new-chat"
            />
          </View>
        </View>
      )}

      {view === 'history' ? (
        <AssistantThreadList
          bottomInset={insets.bottom}
          onDeleteThread={deleteThread}
          onOpenThread={openSavedThread}
          onRetry={() => void loadThreads()}
          status={threadsStatus}
          threads={threads}
        />
      ) : (
        <KeyboardAvoidingView
          // iOS needs `padding`; Android resizes, so `height`. The iOS sheet
          // pads by the keyboard's height itself (useSheetKeyboardInset).
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          enabled={!sheetKeyboardManaged}
          style={styles.flex}
        >
          <ScrollView
            contentContainerStyle={[styles.listContent, hasConversation ? null : styles.listContentEmpty]}
            // Not `interactive`: KeyboardAvoidingView only hears the keyboard's
            // frame on release, so the composer stayed put while the keyboard
            // followed the finger (a gap opened, then snapped shut).
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            // Android: lets the sheet take a downward drag at the list's top.
            nestedScrollEnabled
            onContentSizeChange={applyScrollIntent}
            onLayout={(event) => {
              viewportHeightRef.current = event.nativeEvent.layout.height;
            }}
            ref={scrollRef}
            style={awaitingJump ? styles.hidden : null}
            testID="assistant-messages"
          >
            {hasConversation
              ? rows.map((row) => (
                  <View key={row.key} onLayout={(event) => recordRowLayout(row.key, event)}>
                    {renderRow(row)}
                  </View>
                ))
              : emptyState}
          </ScrollView>
          <AssistantPhotoCardsSheet
            cards={photo?.status === 'ready' ? photo.cards : []}
            onClose={() => setCardsSheetVisible(false)}
            onEditCard={(index) => {
              setCardsSheetVisible(false);
              setEditingCardIndex(index);
            }}
            onRemoveCard={handleRemovePhotoCard}
            visible={cardsSheetVisible && photo?.status === 'ready'}
          />
          <AssistantPhotoMatchSheet
            candidates={editingCard?.candidates ?? []}
            onClose={() => setEditingCardIndex(null)}
            onSelect={(cardId) => {
              void Haptics.selectionAsync().catch(() => undefined);
              const index = editingCardIndex;
              setPhoto((current) => (current?.status === 'ready' && index != null
                ? {
                    ...current,
                    cards: current.cards.map((card, i) => (i === index ? { ...card, selectedCardId: cardId } : card)),
                  }
                : current));
              setEditingCardIndex(null);
              // Several cards: back to the list after fixing one.
              if (photo?.status === 'ready' && photo.cards.length > 1) {
                setCardsSheetVisible(true);
              }
            }}
            selectedCardId={editingCard?.selectedCardId ?? null}
            visible={editingCard != null}
          />
          <Toast
            durationMs={COPIED_TOAST_MS}
            message="Copied"
            onDismiss={() => setCopiedVisible(false)}
            showDismiss={false}
            style={styles.toast}
            testID="assistant-copied"
            tone="dark"
            visible={copiedVisible}
          />
          <View
            style={[
              styles.composer,
              // Safe-area bottom only while the keyboard is down; over the
              // keyboard the home-indicator inset would be a dead gap.
              { paddingBottom: keyboardVisible ? spacing.xxs : Math.max(insets.bottom, spacing.xxs) },
            ]}
          >
            {composerBlocked ? (
              limitBlock
            ) : (
              <>
                {lastQuestionLeft && !isSending ? (
                  <Text
                    style={[theme.typography.caption, styles.centerText, styles.lastQuestion, { color: theme.colors.gray600 }]}
                    testID="assistant-last-question"
                  >
                    1 question left today
                  </Text>
                ) : null}
                <AssistantComposer
                  attachment={photo ? (
                    <AssistantPhotoChip
                      onRemove={handleRemovePhoto}
                      onRetry={() => void identifyPhoto(photo.file)}
                      state={{ status: photo.status, photoUri: photo.photoUri }}
                    />
                  ) : null}
                  isSending={isSending}
                  maxLength={MAX_QUESTION_LENGTH}
                  onAttachPhoto={(photoSource) => void handleAttachPhoto(photoSource)}
                  onChangeText={setDraft}
                  onSend={() => void handleSend(draft)}
                  placeholder={photo ? 'Ask something, or just send' : undefined}
                  sendBlocked={photo?.status === 'identifying'}
                  sendWithoutText={photo?.status === 'ready'}
                  value={draft}
                />
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  // Room for the sheet's grabber above the toolbar.
  sheetTop: {
    paddingTop: spacing.sm,
  },
  hidden: {
    opacity: 0,
  },
  lastQuestion: {
    paddingBottom: spacing.xxs,
  },
  // Figma toolbar 6530:17088: 16pt sides, 8pt above and below the 40pt controls.
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: layout.pageGutter,
    paddingVertical: spacing.xxs,
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  // Centred on the screen, not between the unequal side controls.
  headerTitle: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  // 16pt under the toolbar, 32pt between turns (Figma 6502:16657).
  listContent: {
    flexGrow: 1,
    gap: spacing.xxl,
    paddingHorizontal: layout.pageGutter,
    paddingVertical: spacing.sm,
  },
  listContentEmpty: {
    justifyContent: 'center',
  },
  // Figma 6607:11726: mark + greeting in the upper third, 16pt apart; the
  // starter chips stack left-aligned at the bottom, just above the composer.
  intro: {
    flexGrow: 1,
    gap: spacing.xxl,
    justifyContent: 'space-between',
  },
  introHead: {
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: INTRO_TOP_OFFSET,
  },
  centerText: {
    textAlign: 'center',
  },
  followUps: {
    paddingTop: spacing.xxxs,
  },
  pendingGroup: {
    gap: spacing.sm,
  },
  photoGroup: {
    gap: spacing.xxs,
  },
  failedRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'flex-end',
  },
  failedText: {
    flexShrink: 1,
  },
  // Top of the thread: never under the composer or the keyboard.
  toast: {
    alignSelf: 'center',
    position: 'absolute',
    top: spacing.sm,
  },
  composer: {
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.xxs,
  },
});
