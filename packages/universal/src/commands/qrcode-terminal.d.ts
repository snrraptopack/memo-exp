/** `qrcode-terminal` has no types of its own: the one function `auwla phone` uses (`cli.ts`). */
declare module 'qrcode-terminal' {
  const qrcode: {
    /** Print `text` as a QR code to the terminal; `small` draws it with half-height blocks. */
    generate(text: string, options?: { small?: boolean }): void;
  };
  export default qrcode;
}
