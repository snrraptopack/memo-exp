// Installing Kasa as an app. Opened from the home screen it runs in its own window, without the
// browser's address bar (public/manifest.webmanifest asks for "standalone").
//
// Chrome and Edge offer the install prompt through `beforeinstallprompt`, which this keeps so a
// button can show it. Safari on iPhone has no prompt: people add it with Share → Add to Home Screen.

type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

export const install = {
  /** Running as the installed app, not in a browser tab. */
  installed: false,
  /** The browser can show its install prompt now. */
  canPrompt: false,
  /** iPhone or iPad Safari, where installing is done by hand from the Share menu. */
  iosHint: false,
  /** The person closed the banner on the chat list. */
  bannerDismissed: false,
};

const DISMISS_KEY = 'kasa.installBannerDismissed';
let deferred: InstallPrompt | null = null;

function standalone() {
  return window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

$effect(() => {
  install.installed = standalone();
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  install.iosHint = ios && !install.installed;
  try {
    install.bannerDismissed = localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    // Storage can be unavailable; the banner just shows again.
  }

  const onPrompt = (event: Event) => {
    event.preventDefault();
    deferred = event as InstallPrompt;
    install.canPrompt = true;
  };
  const onInstalled = () => {
    deferred = null;
    install.canPrompt = false;
    install.installed = true;
  };
  window.addEventListener('beforeinstallprompt', onPrompt);
  window.addEventListener('appinstalled', onInstalled);
  return () => {
    window.removeEventListener('beforeinstallprompt', onPrompt);
    window.removeEventListener('appinstalled', onInstalled);
  };
});

/** Shows the browser's install prompt. Resolves to whether the person installed. */
export async function promptInstall() {
  if (deferred === null) return false;
  const event = deferred;
  deferred = null;
  install.canPrompt = false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  return outcome === 'accepted';
}

export function dismissInstallBanner() {
  install.bannerDismissed = true;
  try {
    localStorage.setItem(DISMISS_KEY, '1');
  } catch {
    // Not remembered, but hidden for now.
  }
}
