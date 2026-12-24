/** What a native host is told of the page's head (`lynx/pages/head.ts`). */
import { expect, it } from 'bun:test';
import { windowHead } from '../../lynx/pages/head';

/** The head's color, as the runtime gives it. */
const colored = (content: string) => [{ key: 'meta:name:theme-color', tag: 'meta', attributes: [['name', 'theme-color'], ['content', content]] as const, text: '' }];

it('passes on the theme color when it changes, in the form a host takes', () => {
  const colors: (string | null)[] = [];
  const head = windowHead({ onTitle() {}, onMenus() {}, onThemeColor: (color) => { colors.push(color); } });

  // The first is sent whatever it is: the phone may still have the last run's.
  head.show([]);
  head.show(colored('#0c0e22'));
  head.show(colored('#0c0e22'));
  head.show(colored('#fff'));
  // A host takes no names.
  head.show(colored('tomato'));
  expect(colors).toEqual([null, '#0c0e22', '#ffffff', null]);
});
