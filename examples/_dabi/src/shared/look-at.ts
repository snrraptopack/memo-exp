/** Have the characters in `element` look this way. Each of the two is from -1 to 1. */
export function lookAt(element: Element | undefined, x: number, y: number): void {
  const within = (value: number) => Math.max(-1, Math.min(1, value)) * 48;
  element?.querySelectorAll<HTMLElement>('[data-pupil]').forEach((pupil) => {
    pupil.style.transform = `translate(${within(x)}%, ${within(y)}%)`;
  });
}
