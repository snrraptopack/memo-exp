// What Kasa accepts as an upload: photos and voice notes up to 8 MB.

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'];
export const MAX_UPLOAD = 8 * 1024 * 1024;

/** Why a file can't be uploaded, or `null` when it can. */
export function uploadProblem(file: File): string | null {
  const type = file.type.split(';')[0];
  if (!IMAGE_TYPES.includes(type) && !AUDIO_TYPES.includes(type)) {
    return 'Send a photo (JPEG, PNG, WebP, GIF) or a voice note.';
  }
  if (file.size > MAX_UPLOAD) {
    return 'Files can be up to 8 MB.';
  }
  return null;
}
