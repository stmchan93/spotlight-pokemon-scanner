// SDK 55: file APIs only from the /legacy entry (the new one throws at runtime).
import { deleteAsync, readAsStringAsync } from 'expo-file-system/legacy';

import type {
  CardGame,
  CatalogSearchResult,
  PhotoCardBox,
  ScannerCapturePayload,
  ScannerMatchResult,
  SpotlightRepository,
} from '@spotlight/api-client';

import { loadNativeImagePicker } from '@/lib/native-image-picker';

/*
  "Photo in chat": the composer's + takes or picks a photo, uncropped: one
  card, a binder page, a screenshot of a listing. The backend finds every card
  in it (photo_card_detector) and each one runs through the same raw visual
  match the scanner uses. A photo where no card edge is found is read as ONE
  card filling the frame (centred 5:7 crop). Only the confirmed card ids go to
  the assistant, never the image. The upload JPEG stays in the cache dir for
  the bubble thumbnail and is deleted when the chat closes.

  Raw lane only: the slab lane needs on-device label OCR the picker path
  doesn't have. A slab photo still matches the card inside it.
*/

export type AssistantPhotoSource = 'camera' | 'library';

/** The scanner's normalized raw-card crop (630x880, 5:7). */
export const ASSISTANT_PHOTO_WIDTH = 630;
export const ASSISTANT_PHOTO_HEIGHT = 880;
/** Matches offered in the picker: the top 10, best first (owner, 2026-11-22). */
export const ASSISTANT_PHOTO_MAX_CANDIDATES = 10;
const CROP_COMPRESS = 0.82;
/** Recorded as the scan's capture_source so chat photos never pass for camera scans. */
export const ASSISTANT_PHOTO_CAPTURE_SOURCE = 'assistant_photo';

export type AssistantPhotoPickResult =
  | { kind: 'picked'; uri: string; width: number; height: number }
  | { kind: 'cancelled' }
  | { kind: 'unavailable' }
  | { kind: 'denied' };

/** A photo the scanner identified: the crop on disk plus the top candidates. */
export type AssistantPhotoMatch = {
  photoUri: string;
  candidates: CatalogSearchResult[];
};

/** One card found in a full photo: where it is + its matches, best first. */
export type AssistantPhotoCard = {
  box: PhotoCardBox['box'];
  candidates: CatalogSearchResult[];
  selectedCardId: string;
};

/** What a sent message carries: the confirmed card(s) + the local thumbnail. */
export type AssistantPhotoAttachment = {
  photoUri: string;
  cardIds: string[];
  label: string;
};

/** Long side of the photo the backend searches for cards. */
const FULL_PHOTO_MAX_SIDE = 2000;
const FULL_PHOTO_COMPRESS = 0.85;
/** Pocket matches in flight at once: enough to overlap round trips, few enough to share the box. */
const PHOTO_MATCH_CONCURRENCY = 4;

/** "Charizard · Base Set 4/102" */
export function assistantPhotoCardLabel(card: Pick<CatalogSearchResult, 'name' | 'setName' | 'cardNumber'>): string {
  const number = (card.cardNumber ?? '').replace(/^#/, '').trim();
  const where = [card.setName?.trim(), number].filter(Boolean).join(' ');
  return where ? `${card.name} · ${where}` : card.name;
}

/**
 * The largest centred 5:7 rect in a width x height image. The picker's crop
 * step frames the card; on iOS that crop is square, so this trims the sides
 * back to the card's own shape.
 */
export function centeredCardCrop(width: number, height: number) {
  const ratio = ASSISTANT_PHOTO_WIDTH / ASSISTANT_PHOTO_HEIGHT;
  let cropWidth = width;
  let cropHeight = height;
  if (width / height > ratio) {
    cropWidth = height * ratio;
  } else {
    cropHeight = width / ratio;
  }
  const w = Math.max(1, Math.floor(cropWidth));
  const h = Math.max(1, Math.floor(cropHeight));
  return {
    originX: Math.max(0, Math.floor((width - w) / 2)),
    originY: Math.max(0, Math.floor((height - h) / 2)),
    width: w,
    height: h,
  };
}

/** Opens the camera or the photo library with a crop step. Never throws. */
export async function pickAssistantPhoto(source: AssistantPhotoSource): Promise<AssistantPhotoPickResult> {
  const ImagePicker = loadNativeImagePicker();
  const launch = source === 'camera' ? ImagePicker?.launchCameraAsync : ImagePicker?.launchImageLibraryAsync;
  if (!ImagePicker || typeof launch !== 'function') {
    return { kind: 'unavailable' };
  }
  // The library opens the system photo picker (PHPicker / Android Photo Picker),
  // which needs no Photos permission; asking for it blocked users who chose
  // "Selected photos" or said no. Only the camera needs a grant.
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (permission?.granted === false) {
      return { kind: 'denied' };
    }
  }
  const result = await launch({
    // No crop step: the whole photo goes up and the backend finds the cards.
    allowsEditing: false,
    mediaTypes: ['images'],
    quality: 1,
  });
  const asset = result?.canceled ? null : result?.assets?.[0];
  if (!asset?.uri) {
    return { kind: 'cancelled' };
  }
  return {
    kind: 'picked',
    uri: asset.uri,
    width: asset.width ?? 0,
    height: asset.height ?? 0,
  };
}

type ImageManipulatorModule = {
  manipulateAsync: (
    uri: string,
    actions?: unknown[],
    saveOptions?: { base64?: boolean; compress?: number; format?: string },
  ) => Promise<{ uri: string; width: number; height: number }>;
  SaveFormat?: { JPEG: string };
};

function loadImageManipulator(): ImageManipulatorModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module, same guard as the other photo screens
    return require('expo-image-manipulator') as ImageManipulatorModule;
  } catch {
    return null;
  }
}

export function deleteAssistantPhoto(uri: string | null | undefined) {
  if (uri && uri.startsWith('file:')) {
    void deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  }
}

/**
 * Centred 5:7 crop resized to 630x880, as a new cache JPEG. The picker's crop
 * step already wrote upright pixels on both platforms (iOS's manipulator also
 * applies any EXIF itself), so no rotation here.
 */
export async function cropAssistantPhoto(
  picked: Extract<AssistantPhotoPickResult, { kind: 'picked' }>,
): Promise<string | null> {
  const manipulator = loadImageManipulator();
  if (!manipulator?.manipulateAsync) {
    return null;
  }
  const format = manipulator.SaveFormat?.JPEG ?? 'jpeg';
  try {
    const upright = await manipulator.manipulateAsync(picked.uri, [], { format });
    if (!upright?.uri || upright.width <= 0 || upright.height <= 0) {
      return null;
    }
    const cropped = await manipulator.manipulateAsync(
      upright.uri,
      [
        { crop: centeredCardCrop(upright.width, upright.height) },
        { resize: { width: ASSISTANT_PHOTO_WIDTH, height: ASSISTANT_PHOTO_HEIGHT } },
      ],
      { compress: CROP_COMPRESS, format },
    );
    deleteAssistantPhoto(upright.uri);
    return cropped?.uri ?? null;
  } catch {
    return null;
  }
}

async function readAsBase64(fileUri: string): Promise<string | null> {
  try {
    return (await readAsStringAsync(fileUri, { encoding: 'base64' })) || null;
  } catch {
    return null;
  }
}

/** The raw visual-match payload for a chat photo: no training artifact (no normalizedImage). */
export function assistantPhotoScanPayload(photoUri: string, game: CardGame | null | undefined): ScannerCapturePayload {
  return {
    mode: 'raw',
    game: game ?? 'pokemon',
    fileUri: photoUri,
    width: ASSISTANT_PHOTO_WIDTH,
    height: ASSISTANT_PHOTO_HEIGHT,
    captureSource: ASSISTANT_PHOTO_CAPTURE_SOURCE,
    submittedAt: new Date().toISOString(),
    readFileAsBase64: readAsBase64,
  };
}

/** Match a cropped chat photo with the scanner's raw lane; the top few cards, best first. */
export async function identifyAssistantPhoto(
  repository: Pick<SpotlightRepository, 'matchScannerCapture'>,
  photoUri: string,
  game: CardGame | null | undefined,
): Promise<CatalogSearchResult[]> {
  const result = await repository.matchScannerCapture(assistantPhotoScanPayload(photoUri, game));
  const seen = new Set<string>();
  return result.candidates
    .filter((card) => card.cardId && !seen.has(card.cardId) && seen.add(card.cardId))
    .slice(0, ASSISTANT_PHOTO_MAX_CANDIDATES);
}

/** The whole photo, upright, long side at most FULL_PHOTO_MAX_SIDE, as a new cache JPEG. */
export async function prepareFullAssistantPhoto(
  picked: Extract<AssistantPhotoPickResult, { kind: 'picked' }>,
): Promise<{ uri: string; width: number; height: number } | null> {
  const manipulator = loadImageManipulator();
  if (!manipulator?.manipulateAsync) {
    return null;
  }
  const format = manipulator.SaveFormat?.JPEG ?? 'jpeg';
  try {
    const upright = await manipulator.manipulateAsync(picked.uri, [], { format });
    if (!upright?.uri || upright.width <= 0 || upright.height <= 0) {
      return null;
    }
    const scale = FULL_PHOTO_MAX_SIDE / Math.max(upright.width, upright.height);
    const resize = scale < 1
      ? [{ resize: { width: Math.round(upright.width * scale), height: Math.round(upright.height * scale) } }]
      : [];
    const out = await manipulator.manipulateAsync(upright.uri, resize, { compress: FULL_PHOTO_COMPRESS, format });
    deleteAssistantPhoto(upright.uri);
    return out?.uri ? { uri: out.uri, width: out.width, height: out.height } : null;
  } catch {
    return null;
  }
}

function uniqueCandidates(result: ScannerMatchResult | null): CatalogSearchResult[] {
  const seen = new Set<string>();
  return (result?.candidates ?? [])
    .filter((card) => card.cardId && !seen.has(card.cardId) && seen.add(card.cardId))
    .slice(0, ASSISTANT_PHOTO_MAX_CANDIDATES);
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Every card in a full photo: the backend finds them (photo-cards prepare),
 * then each runs an ordinary raw visual match. A sideways card has two
 * upright guesses; the better match wins. Grid-inferred spots the matcher
 * calls empty, and failed matches, are dropped. Null when the backend found
 * no card at all (the caller reads the photo as one card instead).
 */
export async function identifyAssistantPhotoCards(
  repository: Pick<SpotlightRepository, 'prepareBinderPage' | 'matchScannerCapture'>,
  photo: { uri: string; width: number; height: number },
  game: CardGame | null | undefined,
): Promise<AssistantPhotoCard[] | null> {
  const prepared = await repository.prepareBinderPage(
    { fileUri: photo.uri, width: photo.width, height: photo.height, detectCards: true },
    { readFileAsBase64: readAsBase64 },
  );
  const boxes = prepared.cards ?? [];
  if (boxes.length === 0) {
    return null;
  }
  const pockets = boxes.flatMap((card) => card.pocketIndexes);
  const matched = await mapWithConcurrency(pockets, PHOTO_MATCH_CONCURRENCY, async (pocketIndex) => {
    try {
      const result = await repository.matchScannerCapture({
        mode: 'raw',
        game: game ?? 'pokemon',
        width: ASSISTANT_PHOTO_WIDTH,
        height: ASSISTANT_PHOTO_HEIGHT,
        captureSource: ASSISTANT_PHOTO_CAPTURE_SOURCE,
        submittedAt: new Date().toISOString(),
        binderPage: { pageToken: prepared.pageToken, pocketIndex },
      });
      return result.emptyPocket ? null : result;
    } catch {
      return null;
    }
  });
  const byPocket = new Map(pockets.map((pocketIndex, index) => [pocketIndex, matched[index]]));
  return boxes.flatMap((card): AssistantPhotoCard[] => {
    const best = card.pocketIndexes
      .map((pocketIndex) => uniqueCandidates(byPocket.get(pocketIndex) ?? null))
      .filter((candidates) => candidates.length > 0)
      .sort((a, b) => (b[0].matchScore ?? 0) - (a[0].matchScore ?? 0))[0];
    return best ? [{ box: card.box, candidates: best, selectedCardId: best[0].cardId }] : [];
  });
}

/** The card a photo card is sent as: the picked match, else the top one. */
export function assistantPhotoSelectedCard(card: AssistantPhotoCard): CatalogSearchResult {
  return card.candidates.find((candidate) => candidate.cardId === card.selectedCardId) ?? card.candidates[0];
}

/** USD total of the picked matches; graded references and non-USD prices are left out. */
export function assistantPhotoTotalUsd(cards: AssistantPhotoCard[]): number | null {
  let total = 0;
  let priced = 0;
  for (const card of cards) {
    const selected = assistantPhotoSelectedCard(card);
    const currency = (selected.currencyCode ?? 'USD').toUpperCase();
    if (selected.marketPrice != null && currency === 'USD' && !selected.priceIsGradedReference) {
      total += selected.marketPrice;
      priced += 1;
    }
  }
  return priced > 0 ? total : null;
}

/** "Charizard · Base Set 4/102" for one card; "12 cards" for several. */
export function assistantPhotoCardsLabel(cards: AssistantPhotoCard[]): string {
  return cards.length === 1 ? assistantPhotoCardLabel(assistantPhotoSelectedCard(cards[0])) : `${cards.length} cards`;
}
