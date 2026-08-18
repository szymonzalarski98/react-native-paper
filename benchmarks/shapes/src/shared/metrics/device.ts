import { Platform } from 'react-native';

/**
 * Best-effort device string without adding a native dependency.
 * Android `Platform.constants` already has Manufacturer/Model (e.g. `samsung SM-A125F`).
 * iOS only exposes the OS version here — override in the UI if you need the marketing name.
 */
export function detectDeviceLabel(): string {
  if (Platform.OS === 'web') return 'browser';

  const constants = Platform.constants as {
    Manufacturer?: string;
    Model?: string;
    Brand?: string;
  };

  if (Platform.OS === 'android') {
    const maker = constants.Manufacturer ?? constants.Brand;
    const model = constants.Model;
    if (maker || model) {
      return [maker, model].filter(Boolean).join(' ');
    }
  }

  return `${Platform.OS} ${String(Platform.Version)}`;
}

export function newProcessRunId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
