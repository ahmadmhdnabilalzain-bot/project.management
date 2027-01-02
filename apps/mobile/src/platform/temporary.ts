import { Directory, File, Paths } from 'expo-file-system';

/** Removes a temporary file the app was handed. One that is already gone is fine. */
export function discard(uri: string): void {
  const file = new File(uri);
  if (file.exists) file.delete();
}

/** What an interrupted picking may have left behind: removed at start and at sign-out. */
export function discardLeftovers(): void {
  for (const name of ['ImagePicker', 'ImageManipulator']) {
    const directory = new Directory(Paths.cache, name);
    if (directory.exists) directory.delete();
  }
}
