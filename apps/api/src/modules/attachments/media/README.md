# Videos and voice notes (P-MEDIA)

Short recordings taken as evidence are ordinary attachments, with three extra rules that
`UploadCompletion` applies before the virus scan.

| Rule                                                                          | Where                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------- |
| Only MP4, MOV and M4A                                                         | `packages/contracts/src/attachments/media.ts` |
| A video up to 3 minutes and 100 MiB, a voice note up to 10 minutes and 25 MiB | the same file                                 |
| No place of recording                                                         | `iso-media.ts`                                |
| A recording sent under another type is refused, by what its first bytes say   | `iso-sniff.ts`                                |
| One large recording is cleaned at a time in each process                      | `attachment.service.ts`                       |

## Photos

A JPEG, PNG, WebP, HEIC or AVIF file loses the position at the same point (`../photo`), whatever
type its sender declared, without moving a byte. The GPS directory of the camera data becomes
empty; XMP, IPTC, comment and text parts are emptied; so is anything appended after the picture.
Orientation, time and camera stay. A photo that cannot be read is refused (`photo_unreadable`,
`ATTACHMENT_PHOTO_UNREADABLE`). Not covered: a position in a maker's private notes inside the
camera data. Files uploaded before this change keep what they have.

## How the place of a recording is removed

The file is not encoded again and no byte moves: it is cleaned in the memory it was read into, and
zeroed in slices (`iso-empty.ts`) so that other requests are answered meanwhile. Every box that playback does not need becomes
empty space, and so does every byte of the media data that no picture, sound or time code sample
points to. A file that cannot be read that way is refused, never passed unchecked: recordings in
fragments, two boxes where one belongs, samples outside the media data, more boxes, tracks or
chunks than any recording has.

Not covered: a position a camera writes inside the picture stream itself.

## When an upload is refused

The log line `Attachment upload rejected` carries `reason`: `media_too_long` or
`media_unreadable`, or `recording_declared_as_another_type`. The person sees `ATTACHMENT_MEDIA_TOO_LONG` or
`ATTACHMENT_MEDIA_UNREADABLE`.

## Playing

The web reads the whole file over the signed link and plays it from memory
(`apps/web/src/features/media`), because the link lives one minute. The edge policy allows this
with `media-src blob:`.
