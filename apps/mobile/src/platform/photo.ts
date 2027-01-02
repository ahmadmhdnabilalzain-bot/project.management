import * as Crypto from 'expo-crypto';
import { discard } from './temporary';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type { Photo } from '../core/outbox';

const LONGEST_SIDE = 2560;

/**
 * One picture from the camera or the library, drawn again as a new JPEG. The new file carries no
 * metadata of the old one, so no position (the walk reads its bytes for it). Nothing goes to the
 * gallery.
 */
export async function takePhoto(from: 'camera' | 'library'): Promise<Photo | null> {
  if (from === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    return null;
  }
  const pick =
    from === 'camera' ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
  const picked = await pick({ mediaTypes: ['images'], exif: false, quality: 1 });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (asset === undefined) return null;
  // The picker's and the encoder's files are plain copies outside the encrypted store.
  let encoded: string | undefined;
  try {
    const context = ImageManipulator.manipulate(asset.uri);
    if (Math.max(asset.width, asset.height) > LONGEST_SIDE) {
      context.resize(
        asset.width >= asset.height ? { width: LONGEST_SIDE } : { height: LONGEST_SIDE },
      );
    }
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
    encoded = saved.uri;
    if (saved.base64 === undefined) return null;
    return { id: Crypto.randomUUID(), base64: saved.base64.replace(/^data:[^,]*,/, '') };
  } finally {
    discard(asset.uri);
    if (encoded !== undefined) discard(encoded);
  }
}
