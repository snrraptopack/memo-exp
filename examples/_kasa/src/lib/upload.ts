import { uploadMedia } from '#server-functions';

/** Makes a large photo smaller before upload: at most 1600px on its longer side, as JPEG. */
export async function shrinkImage(file: File): Promise<File> {
  if (file.type === 'image/gif' || file.size < 400_000) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
    return new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

/** Uploads a photo or voice note and returns the key to send with a message. */
export async function upload(file: File) {
  const prepared = file.type.startsWith('image/') ? await shrinkImage(file) : file;
  const { key } = await uploadMedia(prepared);
  return key;
}
