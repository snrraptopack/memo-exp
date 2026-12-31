/** What a page does with the window that it is in, from its own title bar. */
export const methods = {
  minimize: (_, window) => window.minimize(),
  maximize: (_, window) => window.maximize(),

  // Out of the full screen, or back to the size before `maximize`.
  restore(_, window) {
    if (window.isFullScreen()) {
      window.setFullScreen(false);
      return;
    }
    if (window.isMaximized()) {
      window.unmaximize();
    }
    // Lynxtron 0.0.34 leaves a window without a frame as large as it was.
    if (window.isMaximized() || window.isMinimized()) {
      window.restore();
    }
  },

  // After the page has its answer: there is nobody to give it to afterwards.
  close: (_, window) => void setImmediate(() => window.close()),
};
