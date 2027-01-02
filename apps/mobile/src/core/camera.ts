/**
 * What the code scanner does with the camera permission. The app asks by itself one time; after a
 * refusal the person is told why nothing is shown and decides whether to be asked again.
 */
export type CameraStep = 'wait' | 'ask' | 'scan' | 'refused' | 'blocked';

interface Permission {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}

export function cameraStep(permission: Permission | null, answered: boolean): CameraStep {
  if (permission === null) return 'wait';
  if (permission.granted) return 'scan';
  // Only the phone's settings can allow it from here on.
  if (!permission.canAskAgain) return 'blocked';
  return answered ? 'refused' : 'ask';
}

/**
 * The app's own question. A refusal changes the permission the screen reads, so without this it
 * would ask again at once, and a second refusal blocks the camera for good on Android.
 */
export function oneAsk(answered: () => void): (request: () => Promise<unknown>) => void {
  let asked = false;
  return (request) => {
    if (asked) return;
    asked = true;
    // A question that failed leaves the camera refused, which the screen then says.
    void request().then(answered, answered);
  };
}
