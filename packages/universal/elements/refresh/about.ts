import type { NativeElement } from '../element.ts';

export const refresh: NativeElement = {
  name: 'refresh',
  title: '<ScrollView onRefresh>',
  // Where the listener is set: `setListener(node, "refresh", handler, writes)`, or what is left of that
  // once the bundler has put it in place of its one call: `node.addEventListener("refresh", …)`.
  usedAs: /(?:,|\baddEventListener\()\s*["'`]refresh["'`]\s*,/,
  library: 'xelement-refresh',
  needs: [
    // What Lynx's is made with, which our class for it must see to compile.
    'io.github.scwang90:refresh-layout-kernel:3.0.0-alpha',
    // That one asks of each view under a finger whether it is a `ViewPager2`, and says nowhere that it
    // needs it. Without it every touch failed there, and was lost.
    'androidx.viewpager2:viewpager2:1.0.0',
  ],
  behaviors: ['RefreshBehavior', 'RefreshHeaderBehavior'],
};
