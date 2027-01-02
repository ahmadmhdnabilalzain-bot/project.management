/**
 * Which uploads a revision still counts. Its holder's own always are. A file of another company,
 * which only a hand-over leaves behind, stays one while the revision names it: taken off, it can
 * no longer be retired (row security keeps the row its uploader's), so it is set aside instead.
 */
export const isOnRevision = (
  upload: { readonly uploadedOrgId: string; readonly named: boolean },
  ownerOrgId: string,
): boolean => upload.named || upload.uploadedOrgId === ownerOrgId;
