/** A short word at the top of the screen, where it covers no buttons. */
const SHOWN_FOR = 2200;

export const toast = { id: 0, text: '' };

let timer: ReturnType<typeof setTimeout> | undefined;

export function say(text: string): void {
  clearTimeout(timer);
  toast.id++;
  toast.text = text;
  timer = setTimeout(() => {
    toast.text = '';
  }, SHOWN_FOR);
}
