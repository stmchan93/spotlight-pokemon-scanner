// react-test-renderer's internal `reportGlobalError` (newer versions) tries to
// dispatch an `error` event on `window` when an uncaught error fires during
// commit. In the React Native jest env there is no full DOM `window`, so the
// dispatch itself throws and masks the real failure. Stub it so React's error
// reporter can complete its no-op path.
const __globalAny = globalThis as { window?: { dispatchEvent?: (event: unknown) => boolean } };
if (__globalAny.window && typeof __globalAny.window.dispatchEvent !== 'function') {
  __globalAny.window.dispatchEvent = () => true;
}

// Keep React a singleton across jest.resetModules(): a re-required module
// otherwise gets a second copy and every hook in it reads a null dispatcher.
const mockReactSingleton = jest.requireActual('react');
jest.mock('react', () => mockReactSingleton);

// Reanimated v4 delegates its worklet runtime to react-native-worklets, whose
// native module isn't present under jest. Mock it first so requiring the
// reanimated mock doesn't try to initialize native worklets.
jest.mock('react-native-worklets', () => require('react-native-worklets/lib/module/mock'));

// Reanimated ships an official jest mock that no-ops the worklet runtime so
// components render synchronously in tests.
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
// The mock lacks `useFrameCallback` ("ADD ME IF NEEDED"); add an inert one to
// the mock MODULE, since expo-router's testing-library re-mocks reanimated
// with that same module object.
{
  const reanimatedMock = require('react-native-reanimated/mock');
  reanimatedMock.useFrameCallback ??= () => ({ callbackId: -1, isActive: false, setActive: () => undefined });
}

// FlashList v2 refuses to load off the New Architecture, which jest isn't.
// Its own setup file stubs the synchronous native measurements (400x900
// window, 100x100 items).
jest.mock('@shopify/flash-list/dist/isNewArch', () => ({ isNewArch: () => true }));
require('@shopify/flash-list/jestSetup');

jest.mock('expo-font', () => ({
  useFonts: () => [true, null],
}));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('iconoir-react-native', () => {
   
  const React = require('react');
   
  const { View } = require('react-native');

  const make = (name: string) => {
    const Component = (props: Record<string, unknown>) =>
      React.createElement(View, {
        ...props,
        testID: props.testID ?? `iconoir-${name}`,
      });
    Component.displayName = `MockIconoir(${name})`;
    return Component;
  };

  const icons = {
    Star: make('star'),
    StarSolid: make('star-solid'),
    Bookmark: make('bookmark'),
    BoxIso: make('box-iso'),
    ViewGrid: make('view-grid'),
    ArrowUp: make('arrow-up'),
    ArrowDown: make('arrow-down'),
    ArrowUpRightSquare: make('arrow-up-right-square'),
    ChatBubbleEmpty: make('chat-bubble-empty'),
    Check: make('check'),
    CheckCircle: make('check-circle'),
    CheckCircleSolid: make('check-circle-solid'),
    Copy: make('copy'),
    DataTransferBoth: make('data-transfer-both'),
    DollarCircle: make('dollar-circle'),
    EditPencil: make('edit-pencil'),
    Eye: make('eye'),
    EyeClosed: make('eye-closed'),
    Filter: make('filter'),
    FilterList: make('filter-list'),
    Apple: make('apple'),
    Google: make('google'),
    GraphUp: make('graph-up'),
    GridPlus: make('grid-plus'),
    Heart: make('heart'),
    HeartSolid: make('heart-solid'),
    Mail: make('mail'),
    LogOut: make('log-out'),
    MagicWand: make('magic-wand'),
    MediaImage: make('media-image'),
    Camera: make('camera'),
    Globe: make('globe'),
    Menu: make('menu'),
    Minus: make('minus'),
    MoreHoriz: make('more-horiz'),
    MoreHorizCircle: make('more-horiz-circle'),
    Calendar: make('calendar'),
    Cart: make('cart'),
    ScanQrCode: make('scan-qr-code'),
    NavArrowDown: make('nav-arrow-down'),
    NavArrowLeft: make('nav-arrow-left'),
    Bell: make('bell'),
    NavArrowRight: make('nav-arrow-right'),
    NavArrowUp: make('nav-arrow-up'),
    Plus: make('plus'),
    RefreshDouble: make('refresh-double'),
    Scanning: make('scanning'),
    Search: make('search'),
    SendDiagonal: make('send-diagonal'),
    Settings: make('settings'),
    ShareIos: make('share-ios'),
    Xmark: make('xmark'),
    Suitcase: make('suitcase'),
    ThumbsUp: make('thumbs-up'),
    Trash: make('trash'),
    Triangle: make('triangle'),
    TriangleSolid: make('triangle-solid'),
    Upload: make('upload'),
  };

  /*
    A PROXY, not a bare object. The map above is an allowlist, and importing an
    icon that is not on it yields `undefined` — which React reports as "Element
    type is invalid … got: undefined" pointing at the RENDERING component, not at
    the missing mock. Adding one icon to a screen then takes out every test that
    renders it, with an error naming the wrong file.

    Unknown names are minted on demand instead, so the mock never has to be kept
    in sync with what the app imports. The explicit entries stay because their
    testIDs (`iconoir-<kebab-name>`) are asserted on; the fallback derives the
    same shape from the exported name.
  */
  return new Proxy(icons as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target || typeof prop !== 'string') {
        return target[prop];
      }
      // `__esModule`, `default`, and jest's own probing must not become icons.
      if (prop.startsWith('__') || prop === 'default' || prop[0] !== prop[0]?.toUpperCase()) {
        return undefined;
      }
      const kebab = prop.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
      target[prop] = make(kebab);
      return target[prop];
    },
  });
});

jest.mock('react-native-image-colors', () => ({
  getColors: jest.fn(async () => ({
    platform: 'ios',
    background: '#0D2B35',
    primary: '#1A4A5A',
    secondary: '#6D8C96',
    detail: '#FFFFFF',
    quality: 'low',
  })),
}));

jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  // Render a plain View in tests — the wave animation needs a real WebView,
  // but screens only need it to mount without the native module present.
  return {
    WebView: (props: Record<string, unknown>) =>
      React.createElement(View, { testID: props.testID ?? 'mock-webview' }),
  };
});

jest.mock('expo-splash-screen', () => ({
  hideAsync: jest.fn(),
  preventAutoHideAsync: jest.fn(),
  setOptions: jest.fn(),
}));

jest.mock('expo-web-browser', () => ({
  maybeCompleteAuthSession: jest.fn(),
  openAuthSessionAsync: jest.fn(async () => ({ type: 'cancel' })),
}));

jest.mock('expo-auth-session', () => ({
  makeRedirectUri: jest.fn(() => 'spotlight://login-callback'),
}));

jest.mock('expo-auth-session/build/QueryParams', () => ({
  getQueryParams: jest.fn(() => ({ errorCode: null, params: {} })),
}));

const mockedExpoConstants = {
  expoConfig: {
    extra: {},
    name: 'Spotlight',
    scheme: 'spotlight',
    version: '1.0.0',
    ios: {
      buildNumber: '11',
    },
    android: {
      versionCode: 11,
    },
  },
};

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: mockedExpoConstants,
}));

jest.mock('expo-application', () => ({
  applicationId: 'com.spotlight.tests',
  nativeApplicationVersion: '1.0.0',
  nativeBuildVersion: '11',
}));

jest.mock('expo-device', () => ({
  DeviceType: {
    PHONE: 1,
    TABLET: 2,
    DESKTOP: 3,
    TV: 4,
  },
  brand: 'Apple',
  deviceType: 1,
  isDevice: true,
  manufacturer: 'Apple',
  modelName: 'iPhone 16 Pro',
  osName: 'iOS',
  osVersion: '18.0',
}));

jest.mock('expo-localization', () => ({
  getCalendars: jest.fn(() => [{
    timeZone: 'America/Los_Angeles',
  }]),
  getLocales: jest.fn(() => [{
    languageTag: 'en-US',
  }]),
}));

jest.mock('posthog-react-native', () => {
  const React = require('react');

  class MockPostHog {
    capture = jest.fn();
    identify = jest.fn();
    register = jest.fn();
    reset = jest.fn();
    screen = jest.fn(async () => {});
  }

  return {
    PostHog: MockPostHog,
    PostHogProvider: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

jest.mock('expo-blur', () => {
   
  const { View } = require('react-native');

  return {
    BlurView: View,
  };
});

jest.mock('expo-glass-effect', () => {
   
  const { View } = require('react-native');

  // Real Liquid Glass only exists on an iOS 26 device + Xcode-26 build, so in
  // tests glass is always unavailable — components render their solid fallback.
  return {
    GlassView: View,
    isLiquidGlassAvailable: () => false,
  };
});

jest.mock('expo-image', () => {
   
  const React = require('react');
   
  const { View } = require('react-native');

  const MockExpoImage = React.forwardRef(({ children, ...props }: any, ref: any) =>
    React.createElement(View, { ...props, ref }, children),
  );
  MockExpoImage.displayName = 'MockExpoImage';
  MockExpoImage.prefetch = jest.fn(async () => true);

  return {
    Image: MockExpoImage,
  };
});

const mockUseKeepAwake = jest.fn();

const mockActivateKeepAwakeAsync = jest.fn(async (_tag?: string) => {});
const mockDeactivateKeepAwake = jest.fn(async (_tag?: string) => {});

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: mockActivateKeepAwakeAsync,
  deactivateKeepAwake: mockDeactivateKeepAwake,
  useKeepAwake: mockUseKeepAwake,
}));

jest.mock('expo-apple-authentication', () => {
   
  const React = require('react');
   
  const { View } = require('react-native');

  const MockAppleAuthenticationButton = ({ children, ...props }: any) => React.createElement(View, props, children);
  MockAppleAuthenticationButton.displayName = 'MockAppleAuthenticationButton';

  return {
    AppleAuthenticationButton: MockAppleAuthenticationButton,
    AppleAuthenticationButtonStyle: {
      BLACK: 'BLACK',
      WHITE: 'WHITE',
    },
    AppleAuthenticationButtonType: {
      CONTINUE: 'CONTINUE',
      SIGN_IN: 'SIGN_IN',
    },
    AppleAuthenticationScope: {
      EMAIL: 'EMAIL',
      FULL_NAME: 'FULL_NAME',
    },
    isAvailableAsync: jest.fn(async () => true),
    signInAsync: jest.fn(async () => ({
      authorizationCode: 'mock-authorization-code',
      fullName: {
        familyName: 'Tester',
        givenName: 'Looty',
      },
      identityToken: 'mock-identity-token',
    })),
  };
});

/*
  expo-notifications is a NATIVE module with no jest presence. Default the mock
  to the shape a real device gives AFTER permission has been granted, so screens
  mount without a permission dance; tests that care flip
  `getPermissionsAsync`/`requestPermissionsAsync` per case.

  `addNotificationResponseReceivedListener` must return a subscription with
  `remove()` — the tap router calls it on cleanup, and an undefined return there
  takes out every test that mounts the root layout.
*/
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3, HIGH: 4, LOW: 2, MAX: 5, MIN: 1, NONE: 0 },
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getExpoPushTokenAsync: jest.fn(async () => ({
    data: 'ExponentPushToken[mock-token]',
    type: 'expo',
  })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({
    canAskAgain: true,
    granted: true,
    status: 'granted',
  })),
  requestPermissionsAsync: jest.fn(async () => ({
    canAskAgain: true,
    granted: true,
    status: 'granted',
  })),
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(async () => {}),
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
}));

jest.mock('react-native-vision-camera', () => {
   
  const React = require('react');
   
  const { View } = require('react-native');

  // capturePhoto -> Photo. saveToTemporaryFileAsync returns '/mock-scan.jpg', which
  // the surface turns into uri 'file:///mock-scan.jpg' (the key the image-manipulator
  // + expo-file-system mocks below recognize). Dimensions mirror the old mock.
  const makeMockPhoto = () => ({
    width: 1080,
    height: 1620,
    saveToTemporaryFileAsync: jest.fn(async () => '/mock-scan.jpg'),
    dispose: jest.fn(() => {}),
  });
  const mockCapturePhoto = jest.fn(async () => makeMockPhoto());

  // <Camera> fires onStarted when "ready" and renders a View so testIDs resolve.
  // `isActive` is FORWARDED onto the rendered View rather than swallowed with
  // the other native-only props: whether the session is running is a behaviour
  // screens are responsible for (mount once, toggle isActive — see
  // `raw-scanner-capture-surface.tsx`), and with it stripped there was no way
  // to assert that from a test. `onStopped` is fired to match, so a screen that
  // gates on the session being live can be driven both ways.
  const Camera = React.forwardRef(({ onStarted, onStopped, device: _device, outputs: _outputs, isActive, ...props }: any, _ref: any) => {
    React.useEffect(() => {
      if (isActive) {
        onStarted?.();
        return;
      }
      onStopped?.();
    }, [isActive, onStarted, onStopped]);
    return React.createElement(View, { ...props, isActive });
  });
  Camera.displayName = 'MockVisionCamera';

  const mockDevice = {
    id: 'mock-back-camera',
    position: 'back',
    name: 'Mock Back Camera',
    minZoom: 1,
    maxZoom: 8,
    neutralZoom: 1,
    physicalDevices: ['ultra-wide-angle', 'wide-angle'],
    hasFlash: false,
    hasTorch: false,
  };

  return {
    Camera,
    CommonResolutions: { HD_16_9: { width: 720, height: 1280 } },
    useCameraDevice: () => mockDevice,
    useCameraPermission: () => ({
      hasPermission: true,
      requestPermission: jest.fn(async () => true),
    }),
    usePhotoOutput: () => ({ capturePhoto: mockCapturePhoto }),
  };
});

// The vision-camera capture path reads base64 from the saved temp file via the
// NON-legacy expo-file-system (the surface imports `expo-file-system`). Mock it so
// base64 is present like the old inline-base64 capture; benign stubs for the rest.
jest.mock('expo-file-system', () => ({
  EncodingType: { UTF8: 'utf8', Base64: 'base64' },
  readAsStringAsync: jest.fn(async () => 'bW9jay1zY2FuLWJhc2U2NA=='),
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  deleteAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(async () => []),
  documentDirectory: 'file:///mock-docs/',
  cacheDirectory: 'file:///mock-cache/',
}));

jest.mock('expo-image-manipulator', () => {
  const dimensionsByUri = new Map<string, { height: number; width: number }>();
  dimensionsByUri.set('file:///mock-scan.jpg', { height: 888, width: 1920 });
  let imageCounter = 0;

  function applyResize(
    current: { height: number; width: number },
    resize: { height?: number | null; width?: number | null },
  ) {
    if (resize.width && resize.height) {
      return {
        height: resize.height,
        width: resize.width,
      };
    }

    if (resize.width) {
      return {
        height: Math.round((current.height / current.width) * resize.width),
        width: resize.width,
      };
    }

    if (resize.height) {
      return {
        height: resize.height,
        width: Math.round((current.width / current.height) * resize.height),
      };
    }

    return current;
  }

  return {
    ImageManipulator: {
      // Mirrors the real `manipulate(source: string | SharedRef<'image'>)`: the
      // scanner's normalize path decodes the capture once and feeds that image
      // ref straight into the crop context, so the mock has to resolve
      // dimensions from a ref as well as from a uri.
      manipulate: jest.fn((source: string | { height: number; width: number }) => {
        let current = typeof source === 'string'
          ? dimensionsByUri.get(source) ?? { height: 1620, width: 1080 }
          : { height: source.height, width: source.width };

        return {
          crop(rect: { height: number; width: number }) {
            current = {
              height: Math.round(rect.height),
              width: Math.round(rect.width),
            };
            return this;
          },
          renderAsync: jest.fn(async () => ({
            height: current.height,
            release: jest.fn(),
            saveAsync: jest.fn(async ({ base64 }: { base64?: boolean } = {}) => {
              const nextUri = `file:///mock-normalized-${imageCounter += 1}.jpg`;
              dimensionsByUri.set(nextUri, current);
              return {
                base64: base64 ? 'bm9ybWFsaXplZC1zY2FuLWJhc2U2NA==' : undefined,
                height: current.height,
                uri: nextUri,
                width: current.width,
              };
            }),
            width: current.width,
          })),
          release: jest.fn(),
          resize(size: { height?: number | null; width?: number | null }) {
            current = applyResize(current, size);
            return this;
          },
          rotate(degrees: number) {
            if (Math.abs(degrees) % 180 === 90) {
              current = {
                height: current.width,
                width: current.height,
              };
            }
            return this;
          },
        };
      }),
    },
    manipulateAsync: jest.fn(async (
      uri: string,
      actions: {
        crop?: { originX: number; originY: number; width: number; height: number };
        resize?: { height?: number | null; width?: number | null };
      }[] = [],
      { base64 }: { base64?: boolean } = {},
    ) => {
      let current = dimensionsByUri.get(uri) ?? { height: 1620, width: 1080 };

      actions.forEach((action) => {
        if (action.crop) {
          current = {
            height: Math.round(action.crop.height),
            width: Math.round(action.crop.width),
          };
          return;
        }

        if (action.resize) {
          current = applyResize(current, action.resize);
        }
      });

      const nextUri = `file:///mock-normalized-${imageCounter += 1}.jpg`;
      dimensionsByUri.set(nextUri, current);

      return {
        base64: base64 ? 'bm9ybWFsaXplZC1zY2FuLWJhc2U2NA==' : undefined,
        height: current.height,
        uri: nextUri,
        width: current.width,
      };
    }),
    SaveFormat: {
      JPEG: 'jpeg',
      PNG: 'png',
      WEBP: 'webp',
    },
    // Values are the real enum's own strings. A horizontal flip leaves both
    // dimensions alone, so `manipulateAsync` above needs no branch for it — but
    // the export has to exist, or the un-mirror path silently takes its
    // missing-from-an-old-binary fallback and the mock stops proving anything.
    FlipType: {
      Horizontal: 'horizontal',
      Vertical: 'vertical',
    },
  };
});

jest.mock('expo-document-picker', () => ({
  getDocumentAsync: jest.fn(async () => ({
    canceled: true,
    assets: null,
  })),
}));

// Screens reach the picker through `@/lib/native-image-picker`, which probes the
// NATIVE registry first (an OTA can ship expo-image-picker's JS onto a binary
// that has no native half — that is what crashed the post composer). Under jest
// no native module exists, so hand back the mocked JS below; the missing-module
// path is what binaries in the field hit, not what these tests cover.
jest.mock('@/lib/native-image-picker', () => ({
   
  loadNativeImagePicker: () => require('expo-image-picker'),
}));

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: null })),
}));

// The scanner now reads captured images via `expo-file-system/legacy` (SDK 55:
// readAsStringAsync only works from /legacy). Return the same mock base64 the
// non-legacy mock does so the scan match payload carries a sourceImage.
jest.mock('expo-file-system/legacy', () => ({
  EncodingType: {
    UTF8: 'utf8',
    Base64: 'base64',
  },
  readAsStringAsync: jest.fn(async () => 'bW9jay1zY2FuLWJhc2U2NA=='),
  writeAsStringAsync: jest.fn(async () => {}),
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  deleteAsync: jest.fn(async () => {}),
  readDirectoryAsync: jest.fn(async () => []),
  documentDirectory: 'file:///mock-docs/',
  cacheDirectory: 'file:///mock-cache/',
}));

// The scan tray's SQLite store runs on a node:sqlite-backed fake (real SQL,
// in-memory, keyed by DB name). Emptied before every test so trays never leak
// between tests; schema survives, like a cleared app.
jest.mock('@/features/scanner/tray-sqlite-module', () => ({
  loadTraySQLite: () => require('./test-support/fake-expo-sqlite'),
}));
beforeEach(() => {
  require('./test-support/fake-expo-sqlite').__resetFakeSQLite();
});

// The smart search remembers recent answers per query; every test starts empty.
beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy: most suites never load search
  require('@/features/catalog/hooks/use-smart-catalog-search').resetSmartResultCacheForTests();
});

// Tests start with the AI permission given (the test owner is 'anonymous');
// ai-consent-test covers the prompt itself.
beforeEach(() => {
  require('@/features/assistant/ai-consent').resetAiConsentForTests(['anonymous']);
});

// A card-page open claims its card until the page appears; with a mocked
// router no page ever does, so every test starts unclaimed.
beforeEach(() => {
  require('@/features/cards/card-detail-open-guard').resetCardDetailOpenGuard();
});
