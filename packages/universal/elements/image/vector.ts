/**
 * A picture that is a drawing, `<img src="logo.svg">`. Lynx's image knows no SVG and showed nothing. Its `<svg>` takes one as a
 * text, so such an `<img>` has that in place of an image. One that the app imports is in the bundle, and any other is
 * fetched.
 */
import { mediaAddress } from '../../lynx/tree/media-address';
import type { Size } from './loading';

/** Whether an address is one of a drawing. */
export function isDrawing(address: string | null): boolean {
  return address !== null && /^data:image\/svg\+xml|^[^?#]+\.svg(?:[?#]|$)/i.test(address);
}

/** The text of the drawing at `address`. */
export async function drawingAt(address: string): Promise<string> {
  const from = mediaAddress(address);
  const [, how, inside] = /^data:image\/svg\+xml([^,]*),(.*)$/is.exec(from) ?? [];
  if (inside !== undefined) {
    return drawingIn(how!, inside);
  }
  // By another name: the build puts the network in an app where it finds `fetch`, and this is in every app.
  const { fetch: load } = globalThis;
  const answer = await load(from);
  if (!answer.ok) {
    throw new Error(`auwla: ${address} could not be loaded: ${answer.status}.`);
  }
  return answer.text();
}

/** The text in a `data:` address. */
export function drawingIn(how: string, inside: string): string {
  if (!/;base64$/i.test(how)) {
    return decodeURIComponent(inside.replace(/%(?![\da-f]{2})/gi, '%25'));
  }
  const bytes = atob(inside);
  return new TextDecoder().decode(Uint8Array.from(bytes, (letter) => letter.charCodeAt(0)));
}

const ROOT = /<svg\b[^>]*>/i;

/** The size that a drawing says it has, or the shape of what is in it. */
export function sizeOfDrawing(text: string): Size | undefined {
  const root = ROOT.exec(text)?.[0] ?? '';
  const said = (name: string) => Number.parseFloat(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(root)?.[1] ?? '');
  const [, , wide, tall] = /\sviewBox\s*=\s*["']([^"']*)["']/i.exec(root)?.[1]?.trim().split(/[\s,]+/).map(Number) ?? [];
  const [width, height] = [said('width'), said('height')];
  const ratio = wide !== undefined && tall !== undefined && wide > 0 && tall > 0 ? wide / tall : undefined;
  if (width > 0 && height > 0) {
    return { width, height };
  }
  if (ratio === undefined) {
    return width > 0 || height > 0 ? { width: width || 300, height: height || 150 } : undefined;
  }
  return width > 0 ? { width, height: width / ratio } : height > 0 ? { width: height * ratio, height } : { width: wide!, height: tall! };
}

/** `text` as Lynx takes it: it fills the element's box, by its `viewBox`, as `object-fit` asks. */
export function drawingToFill(text: string, fit: string | undefined): string {
  const size = sizeOfDrawing(text);
  return text.slice(text.search(ROOT)).replace(ROOT, (root) => {
    const kept = root.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    const withBox = /\sviewBox\s*=/i.test(kept) || size === undefined ? kept : kept.replace(/^<svg/i, `<svg viewBox="0 0 ${size.width} ${size.height}"`);
    const named = /\sxmlns\s*=/.test(withBox) ? withBox : withBox.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return fit !== 'cover' ? named : named.replace(/\spreserveAspectRatio\s*=\s*(?:"[^"]*"|'[^']*')/i, '').replace(/^<svg/i, '<svg preserveAspectRatio="xMidYMid slice"');
  });
}
