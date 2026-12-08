import { Image as ExpoImage, type ImageErrorEventData, type ImageProps as ExpoImageProps } from 'expo-image';
import { useCallback, useState } from 'react';

import { reportImageLoadFailure } from '@/lib/observability/image-load-failure';

export type CachedImageCachePolicy = NonNullable<ExpoImageProps['cachePolicy']>;

export const imageCachePolicy = {
  backdrop: 'disk',
  full: 'disk',
  hero: 'disk',
  localPreview: 'memory-disk',
  thumbnail: 'memory-disk',
} as const satisfies Record<string, CachedImageCachePolicy>;

type CachedImageProps = Omit<ExpoImageProps, 'cachePolicy' | 'contentFit' | 'source'> & {
  cachePolicy?: CachedImageCachePolicy;
  contentFit?: ExpoImageProps['contentFit'];
  /** Shown when the image can't be loaded even after a retry. */
  fallbackUri?: string | null;
  source?: ExpoImageProps['source'];
  uri?: string | null;
};

// first try → one fresh download (remote only) → fallbackUri
type LoadStage = 'first' | 'retry' | 'fallback';

function sourceUri(source: ExpoImageProps['source']): string | null {
  if (typeof source === 'string') {
    return source;
  }
  if (source && typeof source === 'object' && 'uri' in source && typeof source.uri === 'string') {
    return source.uri;
  }
  return null;
}

function nextStage(stage: LoadStage, uri: string, fallbackUri: string | null | undefined): LoadStage | null {
  if (stage === 'first' && /^https?:/i.test(uri)) {
    return 'retry';
  }
  return stage !== 'fallback' && fallbackUri && fallbackUri !== uri ? 'fallback' : null;
}

export function CachedImage({
  cachePolicy = imageCachePolicy.thumbnail,
  contentFit = 'cover',
  fallbackUri,
  onError,
  source,
  uri,
  ...props
}: CachedImageProps) {
  const resolvedSource = source ?? (uri ? { uri } : null);
  const primaryUri = sourceUri(resolvedSource);

  // Tagged with its uri, so a recycled list cell starts over on a new image.
  const [failure, setFailure] = useState<{ stage: LoadStage; uri: string } | null>(null);
  const stage = failure && failure.uri === primaryUri ? failure.stage : 'first';

  const handleError = useCallback((event: ImageErrorEventData) => {
    const next = primaryUri ? nextStage(stage, primaryUri, fallbackUri) : null;
    if (primaryUri && next !== 'retry' && stage !== 'fallback') {
      reportImageLoadFailure(primaryUri, event?.error);
    }
    if (primaryUri && next) {
      setFailure({ stage: next, uri: primaryUri });
    } else {
      onError?.(event);
    }
  }, [fallbackUri, onError, primaryUri, stage]);

  return (
    <ExpoImage
      // A new key per stage: expo-image doesn't reload an unchanged source.
      key={stage}
      contentFit={contentFit}
      {...props}
      // The retry skips the cache, in case the cached copy is the broken one.
      cachePolicy={stage === 'retry' ? 'none' : cachePolicy}
      onError={handleError}
      source={stage === 'fallback' ? { uri: fallbackUri ?? undefined } : resolvedSource}
    />
  );
}
