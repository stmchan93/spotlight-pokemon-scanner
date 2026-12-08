describe('observability context', () => {
  afterEach(() => {
    jest.resetModules();
  });

  it('falls back cleanly when Expo native modules are unavailable', () => {
    jest.resetModules();
    jest.doMock('expo-application', () => {
      throw new Error("Cannot find native module 'ExpoApplication'");
    });
    jest.doMock('expo-device', () => {
      throw new Error("Cannot find native module 'ExpoDevice'");
    });
    jest.doMock('expo-localization', () => {
      throw new Error("Cannot find native module 'ExpoLocalization'");
    });

    let properties: Record<string, unknown> | undefined;

    expect(() => {
      jest.isolateModules(() => {
        const {
          getPostHogCustomAppProperties,
        } = require('@/lib/observability/context') as typeof import('@/lib/observability/context');
        properties = getPostHogCustomAppProperties();
      });
    }).not.toThrow();

    expect(properties).toEqual(expect.objectContaining({
      $app_namespace: null,
      $device_manufacturer: null,
      $device_model: null,
      $device_type: 'Mobile',
      $is_emulator: null,
      $locale: null,
    }));
  });

  it('reports the running OTA bundle and $os, null when expo-updates is absent', () => {
    jest.resetModules();
    jest.doMock('expo-updates', () => ({
      channel: 'production',
      isEmbeddedLaunch: false,
      isEmergencyLaunch: false,
      runtimeVersion: '1.3.0',
      updateId: '019fece6-aaaa',
    }));
    let properties: Record<string, unknown> | undefined;
    jest.isolateModules(() => {
      const context = require('@/lib/observability/context') as typeof import('@/lib/observability/context');
      properties = context.getPostHogCustomAppProperties();
    });
    expect(properties).toEqual(expect.objectContaining({
      $os: expect.any(String),
      ota_channel: 'production',
      ota_is_embedded_launch: false,
      ota_is_emergency_launch: false,
      ota_runtime_version: '1.3.0',
      ota_update_id: '019fece6-aaaa',
    }));
    expect(properties?.$os).not.toBe('ios');

    jest.resetModules();
    jest.doMock('expo-updates', () => {
      throw new Error("Cannot find native module 'ExpoUpdates'");
    });
    let update: Record<string, unknown> | undefined;
    jest.isolateModules(() => {
      const context = require('@/lib/observability/context') as typeof import('@/lib/observability/context');
      update = context.getObservabilityUpdateContext();
    });
    expect(update).toEqual({
      ota_channel: null,
      ota_is_embedded_launch: null,
      ota_is_emergency_launch: null,
      ota_runtime_version: null,
      ota_update_id: null,
    });
    jest.dontMock('expo-updates');
  });
});
