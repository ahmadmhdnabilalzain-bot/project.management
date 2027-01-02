import * as LocalAuthentication from 'expo-local-authentication';
import type { DeviceLock } from '../core/screen-lock';

export const deviceLock: DeviceLock = {
  async isSet() {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    return level !== LocalAuthentication.SecurityLevel.NONE;
  },
  async ask(prompt) {
    const answer = await LocalAuthentication.authenticateAsync({
      promptMessage: prompt,
      // The phone's code opens the app where a face or a finger is not set or not recognised.
      disableDeviceFallback: false,
    });
    return answer.success;
  },
};
