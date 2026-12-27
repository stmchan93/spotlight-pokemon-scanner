import { IconCameraRotate, IconPhoto } from '@tabler/icons-react-native';
import { useRouter } from 'expo-router';
// GOTCHA (this repo was burned by it — caused 100% scanner image loss): the
// file-system APIs must be imported from 'expo-file-system/legacy'. The new
// 'expo-file-system' entry's stubs typecheck clean but THROW at runtime.
import { cacheDirectory, deleteAsync, writeAsStringAsync } from 'expo-file-system/legacy';
import { Image as ExpoImage } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type {
  NormalizedBox,
  NormalizedPoint,
  WhosThatPokemonMatch,
} from '@spotlight/api-client';
import {
  AppText,
  colors,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  IconButton,
  radii,
  spacing,
  StateCard,
  textStyles,
} from '@spotlight/design-system';

import { ChromeBackButton, chromeBackButtonSize } from '@/components/chrome-back-button';
import { loadNativeImagePicker } from '@/lib/native-image-picker';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { requestAiConsent } from '@/features/assistant/ai-consent';
import { useVisionCameraCapture } from '@/features/scanner/use-vision-camera-capture';
import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

import { officialArtworkUrl } from '../artwork';
import { EvolutionCue } from '../components/evolution-cue';
import { FaceLockOn } from '../components/face-lock-on';
import { RevealMorph } from '../components/reveal-morph';
import { ScanningTheater } from '../components/scanning-theater';
import { ResultPanel } from '../components/result-panel';
import { resolveEvolvingName } from '../evolution-copy';
import { extractSelfiePalette, fallbackSelfiePalette } from '../palette';

const isTestEnv = process.env.NODE_ENV === 'test';

// The scanning theater plays for at least this long even when the API answers
// faster, so the reveal never feels instant/anticlimactic. Sized to the
// theater's own palette-sampling stagger (5 swatches at 420ms) — the lock-on
// phase now carries the "analysing you" beat, so the floor no longer has to.
// Shortened under jest so screen tests can walk the phases on real timers.
const MIN_THEATER_MS = isTestEnv ? 40 : 2400;

const SHARE_FILE_NAME = 'whos-that-pokemon.png';

type Phase = 'capture' | 'scanning' | 'lockon' | 'evolving' | 'reveal' | 'result';

type SelfieCapture = {
  uri: string;
  jpegBase64: string;
  width: number;
  height: number;
};

// expo-sharing is a NATIVE module added after some shipped binaries were built,
// and OTA'd JS must not crash on them — lazy-require and fall back to RN Share
// (same pattern as portfolio/export-collection.ts).
type SharingModule = {
  isAvailableAsync: () => Promise<boolean>;
  shareAsync: (
    url: string,
    options?: { mimeType?: string; UTI?: string; dialogTitle?: string },
  ) => Promise<void>;
};
function loadSharingModule(): SharingModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module: expo-sharing may be missing from the binary
    return require('expo-sharing') as SharingModule;
  } catch {
    return null;
  }
}

// expo-image-manipulator is a NATIVE module that can be missing from the binary
// an OTA'd JS bundle is running on — same lazy-require guard the composer and
// Edit Profile use. See `bakeCaptureOrientation` for what happens when it is.
type ImageManipulatorModule = {
  manipulateAsync: (
    uri: string,
    actions?: unknown[],
    saveOptions?: { base64?: boolean; compress?: number; format?: string },
  ) => Promise<{ uri: string; width: number; height: number; base64?: string }>;
  SaveFormat: { JPEG: string };
  // Optional like `SaveFormat` is treated below: an older binary may predate it,
  // and the literal it resolves to (`'horizontal'`) is the enum's own value.
  FlipType?: { Horizontal: string };
};
function loadImageManipulator(): ImageManipulatorModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- optional native module: expo-image-manipulator may be missing from the binary
    return require('expo-image-manipulator') as ImageManipulatorModule;
  } catch {
    return null;
  }
}

/**
 * Bake the capture's EXIF orientation — and its EXIF MIRROR — into its PIXELS.
 *
 * THE BUG THIS FIXES. vision-camera saves the still in the sensor's native
 * orientation — landscape, e.g. 3840x2160 — and records how to turn it upright
 * as an EXIF flag (`Photo.orientation`: "applied lazily via EXIF flags"). That
 * leaves the three consumers of this photo disagreeing about which way is up:
 *
 *   - `expo-image` (SDWebImage / Glide) APPLIES the flag, so on screen it is
 *     portrait;
 *   - the backend decodes with PIL, which does NOT apply it (`person_cutout.py`
 *     says so outright: "No EXIF transpose is applied anywhere in this module"),
 *     so `personOutline` / `personBounds` / `headBox` are normalized against the
 *     LANDSCAPE frame;
 *   - `photo.width` / `photo.height`, which we forward as `sourceWidth` /
 *     `sourceHeight`, are the landscape buffer dims.
 *
 * So the traced outline is effectively rotated 90 degrees against the photo the
 * user is looking at, and the morph deforms a sideways human — which is exactly
 * the "the morphing isn't really there anymore" report.
 *
 * The fix is a pass through the image manipulator. On iOS its FIRST transformer
 * is always `ImageFixOrientationTransformer` ("Guarantees that the original
 * pixel data matches the displayed orientation"), so one no-op pass is enough.
 *
 * ANDROID DOES NOT DO THAT, and assuming it did shipped a regression: the bake
 * stripped the EXIF tag WITHOUT rotating the pixels, so `expo-image` lost the
 * only thing that had been making the selfie upright and it rendered sideways.
 * Hence the second, corrective pass below — gated on measured dimensions rather
 * than `Platform.OS`, so it self-corrects wherever the module is lazy and stays
 * a no-op where it is not.
 *
 * After it, raw pixels == displayed pixels and no coordinate translation is
 * needed anywhere: backend, display and `sourceWidth`/`sourceHeight` all
 * describe the same upright image.
 *
 * The base64 MUST come from this rotated file, not from the original read, or
 * the backend keeps segmenting the landscape frame and nothing improves.
 *
 * DEGRADES GRACEFULLY: a missing native module, a rejected promise, or a result
 * without base64 all return null, and the caller keeps the original capture.
 * A selfie that morphs oddly beats a feature that refuses to run.
 *
 * NOT done inside `use-vision-camera-capture` on purpose: that hook is shared
 * with the scanner, whose capture latency is a tracked product metric.
 *
 * THE MIRROR. The camera runs with `mirrorMode="off"` (see the `<Camera>`), so
 * the preview and the still both show the true, un-mirrored scene on either
 * camera, and `isMirrored` comes back false. `captureUnmirrorActions` is kept as
 * a guard for a platform that mirrors anyway: a mirror rides on the same EXIF
 * flag as the rotation, so only pass 1 (which applies EXIF on iOS) can bake it,
 * and only pass 1 undoes it. Pass 2 rebuilds from the original with the EXIF
 * dropped, mirror included, so it never flips.
 */
type CaptureOrientation = 'up' | 'right' | 'down' | 'left';

/**
 * Degrees to rotate the saved pixels by to bring them upright, clockwise.
 *
 * `orientation` describes where the content's TOP currently sits: `'right'`
 * means "whatever was top is now on the right", so it has to come back
 * counter-clockwise.
 */
export function uprightRotationDegrees(orientation: CaptureOrientation | undefined): number {
  switch (orientation) {
    case 'right':
      return -90;
    case 'left':
      return 90;
    case 'down':
      return 180;
    default:
      return 0;
  }
}

/** The dimensions the capture SHOULD have once it is upright. */
export function uprightDimensions(
  capture: { width: number; height: number },
  orientation: CaptureOrientation | undefined,
): { width: number; height: number } {
  const quarterTurned = orientation === 'left' || orientation === 'right';
  return quarterTurned
    ? { width: capture.height, height: capture.width }
    : { width: capture.width, height: capture.height };
}

/**
 * Pass-1 actions that cancel a mirror baked in with the EXIF rotation. Empty
 * for an un-mirrored capture (the normal case with `mirrorMode="off"`, and
 * always for the back camera). `rotation !== 0` is what makes pass 1's EXIF
 * handling observable, so without it we never flip on a guess.
 */
export function captureUnmirrorActions(
  isMirrored: boolean | undefined,
  rotation: number,
  flipValue: string,
): { flip: string }[] {
  return isMirrored === true && rotation !== 0 ? [{ flip: flipValue }] : [];
}

/**
 * Clockwise degrees that bring a library photo upright, from its EXIF
 * `Orientation` tag (1 up, 3 upside down, 6 needs 90 CW, 8 needs 90 CCW).
 * Mirrored/transposed tags are rare on real photos and are left as-is.
 */
export function exifOrientationRotationDegrees(tag: unknown): number {
  switch (Number(tag)) {
    case 3:
      return 180;
    case 6:
      return 90;
    case 8:
      return -90;
    default:
      return 0;
  }
}

// Library photos are downscaled to the camera path's HD long edge so the
// backend sees the same size of image either way.
const LIBRARY_PHOTO_MAX_EDGE = 1280;

/**
 * Turn a photo-library pick into an upright, EXIF-free JPEG + base64.
 *
 * iOS: the manipulator applies EXIF itself (see the header), so no rotate.
 * Android: it does NOT, so the EXIF rotation is applied explicitly. Returns null
 * when the module is missing or anything fails.
 */
async function bakeLibraryPhoto(
  uri: string,
  exifRotation: number,
  platform: string,
): Promise<SelfieCapture | null> {
  const ImageManipulator = loadImageManipulator();
  if (!ImageManipulator?.manipulateAsync) {
    return null;
  }
  const format = ImageManipulator.SaveFormat?.JPEG ?? 'jpeg';
  try {
    const rotateActions =
      platform === 'android' && exifRotation !== 0 ? [{ rotate: exifRotation }] : [];
    const upright = await ImageManipulator.manipulateAsync(uri, rotateActions, {
      format,
    });
    if (!upright?.uri) {
      return null;
    }
    const longEdge = Math.max(upright.width, upright.height);
    const resizeActions =
      longEdge > LIBRARY_PHOTO_MAX_EDGE
        ? [
            upright.width >= upright.height
              ? { resize: { width: LIBRARY_PHOTO_MAX_EDGE } }
              : { resize: { height: LIBRARY_PHOTO_MAX_EDGE } },
          ]
        : [];
    const baked = await ImageManipulator.manipulateAsync(upright.uri, resizeActions, {
      base64: true,
      compress: 0.9,
      format,
    });
    deleteTempFile(upright.uri);
    if (!baked?.uri || !baked.base64) {
      return null;
    }
    return {
      uri: baked.uri,
      jpegBase64: baked.base64,
      width: baked.width,
      height: baked.height,
    };
  } catch {
    return null;
  }
}

async function bakeCaptureOrientation(
  capture: {
    uri: string;
    base64?: string;
    width: number;
    height: number;
    orientation?: CaptureOrientation;
    isMirrored?: boolean;
  },
): Promise<SelfieCapture | null> {
  const ImageManipulator = loadImageManipulator();
  if (!ImageManipulator?.manipulateAsync) {
    return null;
  }
  const format = ImageManipulator.SaveFormat?.JPEG ?? 'jpeg';
  const options = { base64: true, compress: 0.9, format } as const;
  const expected = uprightDimensions(capture, capture.orientation);
  const rotation = uprightRotationDegrees(capture.orientation);
  const unmirrorActions = captureUnmirrorActions(
    capture.isMirrored,
    rotation,
    ImageManipulator.FlipType?.Horizontal ?? 'horizontal',
  );
  try {
    /*
      PASS 1 — relying on the module to apply EXIF itself, plus the one
      operation that cancels the mirror it applies along with it.

      iOS does apply it: `ImageManipulatorModule.swift` unconditionally pushes
      `ImageFixOrientationTransformer` FIRST — before our actions, which is
      exactly the ordering the flip needs. ANDROID DOES NOT, and that is a
      shipped regression, not a theory: baking on Android stripped the EXIF tag
      WITHOUT rotating the pixels, so `expo-image` lost the only thing that had
      been making the selfie upright and it rendered sideways.
    */
    let baked = await ImageManipulator.manipulateAsync(capture.uri, unmirrorActions, options);
    if (!baked?.uri || !baked.base64) {
      return null;
    }

    /*
      PASS 2 — only when pass 1 demonstrably did not rotate.

      Checked against measured dimensions rather than `Platform.OS`, so this
      self-corrects on whichever platform is (or becomes) lazy, and is a no-op
      where pass 1 already did the work. A quarter turn always swaps width and
      height, so the comparison is unambiguous.

      Rebuilt from `capture.uri`, NOT from pass 1's output — which is why this
      path needs no un-mirroring of its own: dropping the EXIF drops the mirror
      flag with it, and pass 1's flipped file is discarded here unread.
    */
    const alreadyUpright = baked.width === expected.width && baked.height === expected.height;
    if (!alreadyUpright && rotation !== 0) {
      const rotated = await ImageManipulator.manipulateAsync(
        capture.uri,
        [{ rotate: rotation }],
        options,
      );
      if (rotated?.uri && rotated.base64) {
        // Pass 1's output is now dead weight in the cache dir.
        deleteTempFile(baked.uri);
        baked = rotated;
      }
    }

    // Re-read after the possible pass-2 swap: `baked` is reassignable, so the
    // narrowing from the pass-1 guard no longer holds here.
    const jpegBase64 = baked.base64;
    if (!jpegBase64) {
      return null;
    }
    return {
      uri: baked.uri,
      jpegBase64,
      width: baked.width,
      height: baked.height,
    };
  } catch {
    return null;
  }
}

/** Best-effort temp-file delete — the OS clears the cache dir eventually anyway. */
function deleteTempFile(uri: string | null) {
  if (uri) {
    void deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

/**
 * "Who's That Pokémon?" — one screen, five phases in local state:
 * capture (front-camera selfie) → scanning (calm theater plays while the
 * backend matches) → lockon (your face is measured, then the landmark points
 * fly out and settle into the species outline) → reveal (the classic strobe
 * turns that silhouette into the artwork) → result (top-3 + playful reasons +
 * server-composed share card).
 *
 * The selfie is analyzed in the moment and never stored: it travels inline in
 * the request and the temp file is best-effort deleted on reset/unmount.
 */
export function WhosThatPokemonScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { sessionOwnerKey, spotlightRepository } = useAppServices();
  const { currentUser } = useAuth();
  // Front by default; the flip button swaps to the back camera for a photo of
  // someone else (the backend cuts the person out either way).
  const [cameraPosition, setCameraPosition] = useState<'front' | 'back'>('front');
  const { device, Camera, photoOutput, hasPermission, requestPermission, capture } =
    useVisionCameraCapture({ position: cameraPosition, quality: 0.8 });
  // Probed once: hides "Choose from library" on a binary without the picker.
  const [canPickFromLibrary] = useState(() => loadNativeImagePicker() != null);

  const [phase, setPhase] = useState<Phase>('capture');
  const [matchFailed, setMatchFailed] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(isTestEnv);
  const [isCapturing, setIsCapturing] = useState(false);
  const [selfie, setSelfie] = useState<SelfieCapture | null>(null);
  const [palette, setPalette] = useState<string[]>(fallbackSelfiePalette);
  const [matches, setMatches] = useState<WhosThatPokemonMatch[]>([]);
  // Background-removed selfie (data URI) from the backend — lets the morph
  // grab the user's actual outline; null → plain crossfade fallback.
  const [personCutoutUri, setPersonCutoutUri] = useState<string | null>(null);
  // Segmentation geometry for the lock-on. `headBox` is normalized to the
  // ORIGINAL SELFIE; `speciesOutline` to the ARTWORK IMAGE. Both are optional —
  // FaceLockOn falls back to a proportional head box and a scatter exit.
  const [headBox, setHeadBox] = useState<NormalizedBox | null>(null);
  const [speciesOutline, setSpeciesOutline] = useState<NormalizedPoint[] | null>(null);
  // YOUR traced outline, normalized to the PERSON CUTOUT. Paired with
  // `speciesOutline`, it is what lets the reveal deform one shape into the
  // other instead of cutting between two pictures. Optional like the rest.
  const [personOutline, setPersonOutline] = useState<NormalizedPoint[] | null>(null);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  // True only when the reveal is taking over from the lock-on, which already
  // collapsed the scene onto the silhouette.
  const [revealFromSilhouette, setRevealFromSilhouette] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  // Track the live selfie temp file + an incrementing run id so a stale match
  // response (after retake/unmount) can't clobber newer state.
  const selfieUriRef = useRef<string | null>(null);
  const matchRunRef = useRef(0);
  const mountedRef = useRef(true);

  const deleteSelfieFile = useCallback(() => {
    const uri = selfieUriRef.current;
    selfieUriRef.current = null;
    deleteTempFile(uri);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      matchRunRef.current += 1;
      deleteSelfieFile();
    };
  }, [deleteSelfieFile]);

  useEffect(() => {
    if (!hasPermission) {
      void requestPermission();
    }
  }, [hasPermission, requestPermission]);

  /*
    ─────────────────────────────────────────────────────────────────────────
    WHAT MAY LEAVE THIS SCREEN, AND WHAT MAY NOT.
    ─────────────────────────────────────────────────────────────────────────
    The input here is a SELFIE. The product guarantee is that it is never
    persisted, and telemetry does not get to be the quiet exception to that.

    So: no image, no file URI, no hash of either, and nothing derived from the
    face. That last clause is the one with teeth in this file — `palette`,
    `headBox`, `personOutline` and `speciesOutline` are all computed FROM the
    photo, and a dominant-colour palette of a picture of a person is exactly
    the kind of "harmless" derived attribute that should never be shipped.
    None of them appear below, and none of them should be added.

    The species does travel. It is a game outcome rather than a description of
    the person, and it is the only way to notice the model going degenerate
    (every face coming back Pikachu) — which is the reason to measure this at
    all.
  */
  const runMatch = useCallback(async (nextSelfie: SelfieCapture) => {
    const runId = matchRunRef.current + 1;
    matchRunRef.current = runId;
    setMatchFailed(false);
    setPhase('scanning');
    capturePostHogEvent('whos_that_started');

    const startedAt = Date.now();
    try {
      const paletteColors = await extractSelfiePalette(nextSelfie.uri);
      if (matchRunRef.current !== runId) {
        return;
      }
      setPalette(paletteColors);

      const result = await spotlightRepository.whosThatPokemon({
        jpegBase64: nextSelfie.jpegBase64,
        width: nextSelfie.width,
        height: nextSelfie.height,
        palette: paletteColors,
      });

      // Prefetch the top match's artwork while the theater is still running so
      // the reveal crossfade never pops in from a cold network load.
      const topMatch = result.matches[0];
      if (topMatch) {
        void ExpoImage.prefetch(officialArtworkUrl(topMatch.pokedexId)).catch(() => {});
      }

      // Enforce the minimum theater duration even on fast responses.
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs < MIN_THEATER_MS) {
        await delay(MIN_THEATER_MS - elapsedMs);
      }
      if (matchRunRef.current !== runId || !mountedRef.current) {
        return;
      }

      setMatches(result.matches);
      setPersonCutoutUri(result.personCutoutUri ?? null);
      setHeadBox(result.headBox ?? null);
      setSpeciesOutline(result.speciesOutline ?? null);
      setPersonOutline(result.personOutline ?? null);
      setActiveMatchIndex(0);
      setRevealFromSilhouette(false);
      setPhase('lockon');

      // Reported AFTER the staleness guard, so a run someone walked out on is
      // counted as neither completed nor failed. `started` minus the two is the
      // abandon rate, which is the number worth watching on a five-phase
      // animation this long. `duration_ms` is the real round trip, measured
      // before the theater's artificial floor is added back.
      capturePostHogEvent('whos_that_completed', {
        duration_ms: elapsedMs,
        match_count: result.matches.length,
        matched: topMatch != null,
        pokemon: topMatch?.species ?? null,
      });
    } catch {
      if (matchRunRef.current !== runId || !mountedRef.current) {
        return;
      }
      capturePostHogEvent('whos_that_completed', {
        duration_ms: Date.now() - startedAt,
        match_count: 0,
        matched: false,
        pokemon: null,
      });
      setMatchFailed(true);
    }
  }, [spotlightRepository]);

  // A retake replaces the previous selfie — drop its temp file first.
  const acceptSelfie = useCallback(
    async (nextSelfie: SelfieCapture) => {
      // The photo goes to the AI provider: without a yes it is dropped here, unsent.
      if (!(await requestAiConsent(sessionOwnerKey)) || !mountedRef.current) {
        deleteTempFile(nextSelfie.uri);
        return;
      }
      deleteSelfieFile();
      selfieUriRef.current = nextSelfie.uri;
      setSelfie(nextSelfie);
      void runMatch(nextSelfie);
    },
    [deleteSelfieFile, runMatch, sessionOwnerKey],
  );

  const handleCapture = useCallback(async () => {
    if (isCapturing) {
      return;
    }
    setIsCapturing(true);
    try {
      const result = await capture({ includeBase64: true });
      if (!mountedRef.current) {
        return;
      }
      if (!result?.base64) {
        Alert.alert('Capture failed', 'Could not read the photo. Please try again.');
        return;
      }

      // Before ANYTHING reads this photo: bake the EXIF rotation into the
      // pixels, so the backend's outline, the on-screen selfie and the
      // `sourceWidth`/`sourceHeight` we forward all describe one upright image.
      const baked = await bakeCaptureOrientation(result);
      if (!mountedRef.current) {
        // Left mid-bake — leave neither file behind.
        deleteTempFile(result.uri);
        if (baked) {
          deleteTempFile(baked.uri);
        }
        return;
      }
      const nextSelfie: SelfieCapture = baked ?? {
        uri: result.uri,
        jpegBase64: result.base64,
        width: result.width,
        height: result.height,
      };
      if (baked) {
        // The manipulator wrote a new file; the original sideways capture is
        // dead weight (and, being a selfie, is not something to leave lying
        // around in the cache dir).
        deleteTempFile(result.uri);
      }

      await acceptSelfie(nextSelfie);
    } catch {
      if (mountedRef.current) {
        Alert.alert('Capture failed', 'Could not take the photo. Please try again.');
      }
    } finally {
      if (mountedRef.current) {
        setIsCapturing(false);
      }
    }
  }, [acceptSelfie, capture, isCapturing]);

  const handleFlipCamera = useCallback(() => {
    setCameraPosition((current) => (current === 'front' ? 'back' : 'front'));
  }, []);

  const handlePickFromLibrary = useCallback(async () => {
    const ImagePicker = loadNativeImagePicker();
    if (!ImagePicker || isCapturing) {
      return;
    }
    setIsCapturing(true);
    try {
      // The system photo picker needs no Photos permission (see assistant-photo-scan).
      // quality 1 = no picker re-encode, so the EXIF tag still describes the file.
      const result = await ImagePicker.launchImageLibraryAsync({
        allowsEditing: false,
        exif: true,
        mediaTypes: ['images'],
        quality: 1,
      });
      const asset = result?.canceled ? null : result?.assets?.[0];
      if (!asset?.uri || !mountedRef.current) {
        return;
      }
      const baked = await bakeLibraryPhoto(
        asset.uri,
        exifOrientationRotationDegrees(asset.exif?.Orientation),
        Platform.OS,
      );
      if (!mountedRef.current) {
        if (baked) {
          deleteTempFile(baked.uri);
        }
        return;
      }
      if (!baked) {
        Alert.alert('Photo failed', 'Could not read that photo. Please try another.');
        return;
      }
      await acceptSelfie(baked);
    } catch {
      if (mountedRef.current) {
        Alert.alert('Photo failed', 'Could not open your photos. Please try again.');
      }
    } finally {
      if (mountedRef.current) {
        setIsCapturing(false);
      }
    }
  }, [acceptSelfie, isCapturing]);

  const handleRetry = useCallback(() => {
    if (selfie) {
      void runMatch(selfie);
    } else {
      setMatchFailed(false);
      setPhase('capture');
    }
  }, [runMatch, selfie]);

  const handleTryAgain = useCallback(() => {
    matchRunRef.current += 1;
    deleteSelfieFile();
    setSelfie(null);
    setMatches([]);
    setPersonCutoutUri(null);
    setHeadBox(null);
    setSpeciesOutline(null);
    setPersonOutline(null);
    setActiveMatchIndex(0);
    setRevealFromSilhouette(false);
    setPalette(fallbackSelfiePalette);
    setMatchFailed(false);
    // `isCameraReady` is NOT reset here any more. The session's own
    // `onStarted`/`onStopped` drive it now that the camera outlives the phase,
    // and hand-clearing it raced them: the flag went false while the session
    // was already live, so `onStarted` had nothing left to fire and the shutter
    // stayed disabled after a retry.
    setPhase('capture');
  }, [deleteSelfieFile]);

  const handleSelectMatch = useCallback((index: number) => {
    setActiveMatchIndex(index);
    // Promoting an alternate replays the reveal only — the lock-on measures
    // YOUR face and has already happened; repeating it would be filler.
    setRevealFromSilhouette(false);
    setPhase('reveal');
  }, []);

  const handleShare = useCallback(async () => {
    const match = matches[activeMatchIndex];
    if (!match || !selfie || isSharing) {
      return;
    }
    setIsSharing(true);
    try {
      const { pngBase64 } = await spotlightRepository.whosThatShareCard({
        jpegBase64: selfie.jpegBase64,
        species: match.species,
        pokedexId: match.pokedexId,
        reason: match.reason,
        confidence: match.confidence,
      });

      const fileUri = `${cacheDirectory}${SHARE_FILE_NAME}`;
      await writeAsStringAsync(fileUri, pngBase64, { encoding: 'base64' });

      // Prefer expo-sharing (the only path that shares a real FILE on Android);
      // fall back to RN Share's iOS-friendly `url` when the module is missing.
      let sharedViaModule = false;
      const sharing = loadSharingModule();
      if (sharing) {
        try {
          if (await sharing.isAvailableAsync()) {
            await sharing.shareAsync(fileUri, {
              mimeType: 'image/png',
              UTI: 'public.png',
              dialogTitle: "Who's That Pokémon?",
            });
            sharedViaModule = true;
          }
        } catch {
          sharedViaModule = false;
        }
      }
      if (!sharedViaModule) {
        await Share.share({ url: fileUri });
      }

      // The OS sheet was presented; neither path tells us whether it was sent,
      // which is the usual ceiling on share tracking. `is_top_match` is the
      // cheap read on model quality — people promoting an alternate before
      // sharing means the first answer was not the good one.
      capturePostHogEvent('whos_that_shared', {
        is_top_match: activeMatchIndex === 0,
        pokemon: match.species,
      });
    } catch {
      if (mountedRef.current) {
        Alert.alert('Share failed', 'Could not build your share card. Please try again.');
      }
    } finally {
      if (mountedRef.current) {
        setIsSharing(false);
      }
    }
  }, [activeMatchIndex, isSharing, matches, selfie, spotlightRepository]);

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/' as never);
    }
  }, [router]);

  const activeMatch = matches[activeMatchIndex] ?? null;
  const washColor = palette[0] ?? colors.brand;
  // "What? STEPHEN is evolving!" — resolved once here so the lead-in beat and
  // the result payoff can never disagree about your name.
  const evolvingName = resolveEvolvingName(currentUser);
  // The backend traces the outline of the TOP match only, so promoting an
  // alternate must drop it — otherwise the morph would deform into the wrong
  // creature's shape and then colour in as a different one.
  const activeSpeciesOutline = activeMatchIndex === 0 ? speciesOutline : null;

  /*
    Mounted ONCE, never conditionally rendered — vision-camera's documented
    pattern, and the same fix `raw-scanner-capture-surface.tsx` already made
    after conditional mounting "reliably hard-crashed the app". Rendering
    `<Camera>` inside the capture phase tore the native session down on every
    phase change; "Try again" (result → capture) crashed iOS outright.

    An absolute layer, not a flex child: `cameraCanvas` and `resultScroll` are
    both `flex: 1` and would otherwise split the screen. Hidden with `opacity`,
    never unmounted.
  */
  const isCameraMounted = hasPermission && device != null && photoOutput != null;
  const isCapturePhase = phase === 'capture';
  const isFrontCamera = cameraPosition === 'front';

  const renderCameraLayer = () => {
    if (!isCameraMounted) {
      return null;
    }
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          // Hidden, NOT unmounted — the whole point of the note above.
          { opacity: isCapturePhase ? 1 : 0 },
        ]}
      >
        <Camera
          device={device}
          isActive={isCapturePhase}
          // True image on both cameras, preview included — no selfie mirror.
          mirrorMode="off"
          onStarted={() => setIsCameraReady(true)}
          // Re-arms the shutter gate on the next activation. Without it the
          // flag would stay true across a stopped session and the first tap
          // after a retry would fire at a camera that is not live yet.
          onStopped={() => setIsCameraReady(false)}
          orientationSource="interface"
          outputs={[photoOutput]}
          style={StyleSheet.absoluteFillObject}
          testID="wtp-camera"
        />
      </View>
    );
  };

  const renderCapturePhase = () => {
    if (!hasPermission) {
      return (
        <View style={styles.permissionWrap}>
          <StateCard
            actionLabel="Allow camera access"
            actionTestID="wtp-permission-request"
            centered
            message="The camera powers your Pokémon match. If the prompt doesn't appear, enable camera access in Settings."
            onActionPress={() => {
              void requestPermission();
            }}
            testID="wtp-permission"
            title="Camera access needed"
          />
        </View>
      );
    }

    return (
      <View style={styles.cameraCanvas}>
        {isCameraMounted ? null : (
          <View style={[StyleSheet.absoluteFillObject, styles.cameraFallback]} />
        )}

        <View style={[styles.captureFooter, { paddingBottom: insets.bottom + spacing.lg }]}>
          <AppText style={styles.captureHint} testID="wtp-capture-hint">
            {isFrontCamera
              ? 'Take a picture of yourself to find out which Pokémon you look like!'
              : 'Take a picture of someone to find out which Pokémon they look like!'}
          </AppText>
          <View style={styles.captureControls}>
            {canPickFromLibrary ? (
              <IconButton
                accessibilityLabel="Choose from library"
                disabled={isCapturing}
                onPress={() => {
                  void handlePickFromLibrary();
                }}
                size={chromeBackButtonSize}
                testID="wtp-library"
                variant="elevated"
              >
                <IconPhoto
                  color={colors.textPrimary}
                  size={glassNavBubbleGlyphSize}
                  strokeWidth={glassNavBubbleGlyphStrokeWidth}
                />
              </IconButton>
            ) : (
              <View style={styles.captureControlSpacer} />
            )}
            <Pressable
              accessibilityLabel={isFrontCamera ? 'Take selfie' : 'Take photo'}
              accessibilityRole="button"
              disabled={isCapturing || !isCameraReady || !device || !photoOutput}
              onPress={() => {
                void handleCapture();
              }}
              style={({ pressed }) => [
                styles.shutterOuter,
                pressed || isCapturing ? styles.shutterPressed : null,
              ]}
              testID="wtp-shutter"
            >
              <View style={styles.shutterInner} />
            </Pressable>
            <IconButton
              accessibilityLabel={
                isFrontCamera ? 'Switch to back camera' : 'Switch to front camera'
              }
              disabled={isCapturing}
              onPress={handleFlipCamera}
              size={chromeBackButtonSize}
              testID="wtp-flip-camera"
              variant="elevated"
            >
              <IconCameraRotate
                color={colors.textPrimary}
                size={glassNavBubbleGlyphSize}
                strokeWidth={glassNavBubbleGlyphStrokeWidth}
              />
            </IconButton>
          </View>
        </View>
      </View>
    );
  };

  const renderScanningPhase = () => {
    if (matchFailed) {
      return (
        <View style={styles.permissionWrap}>
          <StateCard
            actionLabel="Try again"
            actionTestID="wtp-error-retry"
            centered
            message="The Pokédex glitched mid-lookup. Give it another go."
            onActionPress={handleRetry}
            testID="wtp-error"
            title="No match this time"
          />
        </View>
      );
    }
    return <ScanningTheater palette={palette} selfieUri={selfie?.uri ?? null} />;
  };

  return (
    <View style={styles.root} testID="whos-that-pokemon-screen">
      {/* First child, so every phase below draws over it. */}
      {renderCameraLayer()}
      {phase === 'capture' ? renderCapturePhase() : null}
      {phase === 'scanning' ? renderScanningPhase() : null}
      {/* The lock-on stays mounted through the evolving beat. It ends holding
          YOUR silhouette on a dark stage and the reveal opens on that exact
          shape, so the "…is evolving!" copy is drawn OVER that frame rather
          than replacing it with a card — otherwise the beat would insert a seam
          into the one handoff both components go out of their way to hide. */}
      {(phase === 'lockon' || phase === 'evolving') && activeMatch ? (
        <FaceLockOn
          artworkUrl={officialArtworkUrl(activeMatch.pokedexId)}
          headBox={headBox}
          onDone={() => setPhase('evolving')}
          personOutline={personOutline}
          selfieUri={selfie?.uri ?? null}
          sourceHeight={selfie?.height ?? 0}
          sourceWidth={selfie?.width ?? 0}
          speciesOutline={activeSpeciesOutline}
          washColor={washColor}
        />
      ) : null}
      {phase === 'evolving' && activeMatch ? (
        <EvolutionCue
          name={evolvingName}
          onDone={() => {
            setRevealFromSilhouette(true);
            setPhase('reveal');
          }}
        />
      ) : null}
      {phase === 'reveal' && activeMatch ? (
        <RevealMorph
          artworkUrl={officialArtworkUrl(activeMatch.pokedexId)}
          burstColors={palette}
          fromSilhouette={revealFromSilhouette}
          key={`reveal-${activeMatch.pokedexId}`}
          onDone={() => setPhase('result')}
          personOutline={personOutline}
          selfieUri={selfie?.uri ?? null}
          speciesOutline={activeSpeciesOutline}
          washColor={washColor}
        />
      ) : null}
      {phase === 'result' ? (
        <ScrollView
          contentContainerStyle={[
            styles.resultContent,
            { paddingBottom: insets.bottom + spacing.xxl, paddingTop: insets.top + 64 },
          ]}
          style={styles.resultScroll}
        >
          <ResultPanel
            activeIndex={activeMatchIndex}
            evolvingName={evolvingName}
            isSharing={isSharing}
            matches={matches}
            personCutoutUri={personCutoutUri}
            personOutline={personOutline}
            selfieUri={selfie?.uri ?? null}
            speciesOutline={activeSpeciesOutline}
            washColor={washColor}
            onSelectMatch={handleSelectMatch}
            onShare={() => {
              void handleShare();
            }}
            onTryAgain={handleTryAgain}
          />
        </ScrollView>
      ) : null}

      {/* Chrome overlays every phase so the user can always leave. */}
      <View pointerEvents="box-none" style={[styles.header, { top: insets.top + spacing.xxs }]}>
        <ChromeBackButton onPress={handleBack} testID="wtp-back" />
        <AppText style={styles.headerTitle} testID="wtp-title">
          Who&apos;s That Pokémon?
        </AppText>
        {/* Spacer balances the back button so the title stays centered. */}
        <View style={styles.headerSpacer} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.scannerCanvas,
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    left: spacing.sm,
    position: 'absolute',
    right: spacing.sm,
  },
  headerTitle: {
    ...textStyles.titleSmall,
    color: colors.scannerTextPrimary,
    flex: 1,
    textAlign: 'center',
  },
  headerSpacer: {
    width: 34,
  },
  permissionWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  cameraCanvas: {
    flex: 1,
  },
  cameraFallback: {
    backgroundColor: colors.scannerTray,
  },
  captureFooter: {
    alignItems: 'center',
    bottom: 0,
    gap: spacing.sm,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  captureControls: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xl,
  },
  captureControlSpacer: {
    height: chromeBackButtonSize,
    width: chromeBackButtonSize,
  },
  captureHint: {
    ...textStyles.titleSmall,
    color: colors.scannerTextPrimary,
    marginHorizontal: spacing.xl,
    textAlign: 'center',
  },
  shutterOuter: {
    alignItems: 'center',
    borderColor: colors.scannerTextPrimary,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: 4,
    height: 76,
    justifyContent: 'center',
    width: 76,
  },
  shutterPressed: {
    opacity: 0.6,
  },
  shutterInner: {
    backgroundColor: colors.scannerTextPrimary,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: 58,
    width: 58,
  },
  resultScroll: {
    flex: 1,
  },
  resultContent: {
    paddingHorizontal: spacing.sm,
  },
});
