/**
 * The native build: an app's `.auwla` files as one Lynx bundle, which the desktop host
 * (`auwla desktop`) and Lynx on a phone (`auwla phone`) run.
 *
 * `@auwla/vite` runs it after the web build when the app's config says `universal: true`
 * (`vite.ts`). It compiles the same files the web build compiles, in four steps:
 *
 * 1. **The root component.** The browser's entry mounts it (`mount('root', App)`, as every Auwla
 *    app's `main.ts` does). A native page has no element to mount into; it shows the component
 *    itself, so the build starts from the module the entry imports it from (`findRootComponent`).
 * 2. **Compile.** Auwla's own application build (`createApplication`, as the Vite plugin uses),
 *    with the native runtime module (`lynx/native-runtime.ts`). An app with a server gets its server
 *    functions' client modules, as on the web. A file written for native hosts, `share.native.ts`, is
 *    read in place of the one beside it, `share.ts` (`native-files.ts`). The output goes to
 *    `.auwla/native/` in the project, with three changes a Lynx bundle needs (`forLynx`): no hydration,
 *    every page loaded with the app, and imports of files the compiler does not write (pictures)
 *    pointed at the project's own. Each module's scoped CSS is rewritten for Lynx beside it
 *    (`lynx-css.ts`).
 * 3. **The page.** A generated entry hands the root component to the page code (`lynx/page.ts`),
 *    with the router when the app has routes, the network when it has a server or routes or
 *    calls `fetch` itself, and the native APIs it uses (`native-apis.ts`).
 * 4. **Bundle.** Rsbuild with Lynx's plugins makes `<outDir>/<name>.bundle`: both of Lynx's
 *    threads' code, the CSS and the pictures, in one file.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApplication, fileSystemHost, importCandidates, type Application, type ApplicationBuild } from '@auwla/compiler';
import { asOnDisk } from './disk-path.ts';
import { HAS_WORDS_IN_DRAWINGS } from '../shared/drawings.ts';
import { PLAIN_TAGS } from '../shared/html-tags.ts';
import { GROUND_VARIABLE, INHERITED, RENEWAL_PROPERTY } from '../shared/lynx-names.ts';
import { SUMS } from '../shared/sums.ts';
import type { CssNotes } from '../css/css-notes.ts';
import { laysTiles } from '../css/css-effects.ts';
import { animatesByVariable, type CssContext } from '../css/css-context.ts';
import { easeBetweenSteps } from '../css/css-easings.ts';
import { titleBarAsVariables } from '../css/css-insets.ts';
import { forFingers, withSchemeOfPage } from '../css/css-queries.ts';
import { movesTogether } from '../css/css-moves.ts';
import { smoothShadows } from '../css/css-shadows.ts';
import { withLastSteps } from '../css/css-steps.ts';
import { writesSums } from '../css/css-sums.ts';
import { HAS_BAR } from '../css/css-bars.ts';
import { HAS_TABLE } from '../css/css-tables.ts';
import { withoutLayers } from '../css/css-cascade.ts';
import { dropOtherSteps, movesShapes } from '../css/css-drawings.ts';
import { scaleOf } from '../css/css-weights.ts';
import { broughtBy, importedBy, importsToRun, loadPagesWithTheApp, withNativeImports } from './module-imports.ts';
import { styleFilesOf, withFilesAt, type StyleFile, type StylePiece } from './style-files.ts';
import { cssContext, plainCss, toLynxCss } from '../css/lynx-css.ts';
import type { NativeApi } from '../../apis/index.ts';
import type { UsedByStyles } from '../../elements/element.ts';
import type { NativeElement } from '../../elements/index.ts';
import { authored, namedLocales, neededPermissions, usedNativeApis, usesByOtherNames, usesNetwork, type NeededPermission } from './native-apis.ts';
import { axesOf, fontBytes, fontFilePath, FONTS_FOLDER, fontStyles, projectFonts, type FontFile } from './google-fonts.ts';
import { drawsSvgText, usedNativeElements } from './native-elements.ts';
import { bundleDesktopPlugins, markPlugins, usedPlugins, type NativePlugin, type PluginFiles } from './native-plugins.ts';
import { nativeFile, readPath, withNativeFiles } from './native-files.ts';
import { APIS_FOLDER, ELEMENTS_FOLDER, LYNX_FOLDER, packageFile } from '../package-folders.ts';
import { pluginPageEncoder } from './page-encoder.ts';
import { usesDocument } from './script-names.ts';
import { warnOfUnseen } from './unseen-styles.ts';
import { withDashesSpelledOut, withPatternsKept } from './patterns.ts';
import { classModule } from './unicode-classes.ts';
import { ownFonts, withoutFaces } from './own-fonts.ts';
import { drawingsOf, publicFilesModule, publicPictures } from './public-files.ts';
import { withPlainExports } from './plain-exports.ts';
import { withWaitedCalls } from './waited-calls.ts';

/** What `buildNative` builds, and how. */
export interface NativeBuildOptions {
  /** The project's folder: where its `vite.config.ts` and `package.json` are. */
  readonly root: string;
  /** The browser's entry, as the Vite plugin's `clientEntry` names it: `main.ts`, `src/main.ts`. */
  readonly clientEntry: string;
  /** The app's server entry and its server-only folder, as the Vite plugin's options name them. */
  readonly server?: { readonly entry: string; readonly folder?: string };
  /** Where the bundle goes, relative to `root` or absolute. Default `dist/native`. */
  readonly outDir?: string;
  /** The bundle's name: `<name>.bundle`. Default `app`. */
  readonly name?: string;
  /**
   * The app's server, built into the bundle, for a host that does not name one when it opens the
   * page: Lynx Explorer on a phone (`auwla phone`). The desktop host names it itself.
   */
  readonly serverURL?: string;
  /** Log each request and socket the phone's network makes, to the phone's system log. */
  readonly networkLog?: boolean;
  /** Native APIs to leave out, although the app's code mentions them (`native-apis.ts`). */
  readonly leaveOut?: readonly string[];
  /** The packages that may bring native code of their own (`native-plugins.ts`). */
  readonly plugins?: readonly string[];
  /**
   * Whether the app keeps the last data it showed, to show it at once the next time (`lynx/saved/saved-data.ts`).
   * Default true, for an app that asks a server for any. With the version of the data, where the app names one.
   */
  readonly keepData?: boolean | { readonly version: number };
  /**
   * An earlier build of the app, which this one most likely needs the same of: `auwla android
   * --watch` builds after each save. It then takes half the time, as the first bundle is already the
   * right one unless the app has come to use more. What it no longer uses stays until a build
   * without this.
   */
  readonly earlier?: Pick<NativeBuild, 'apis' | 'network' | 'browserParts'>;
  /** Say only what went wrong. */
  readonly quiet?: boolean;
  /** Where the web fonts go. Default `beside`. */
  readonly fontsGo?: FontPlace;
  /**
   * A module exporting `checks`, for the smoke tests: the page runs one when the desktop host
   * asks (`tests/smoke/`). Apps leave it out.
   */
  readonly checks?: string;
}

/**
 * Where the web fonts of an app are for its host:
 *
 * - `beside`: files in a folder `fonts` beside the bundle, for the desktop. A font is often as large as all else in it.
 * - `inside`: in the bundle, for Lynx Explorer on a phone, which is given nothing but that.
 * - `apart`: the host has them in a way of its own (`NativeBuild.fonts`): Android compares the whole of a font in a bundle for
 *   each text it draws.
 */
export type FontPlace = 'beside' | 'inside' | 'apart';

/** What `buildNative` made. */
export interface NativeBuild {
  /** The bundle's file. */
  readonly bundle: string;
  /** Whether the app has routes, so the page starts the router. */
  readonly router: boolean;
  /** Whether the page has the network: `fetch`, `WebSocket` and the rest. */
  readonly network: boolean;
  /** The native APIs the app uses, which the page has and no others. */
  readonly apis: readonly NativeApi[];
  /** The Android permissions those need for what the app does with them. */
  readonly permissions: readonly NeededPermission[];
  /** The plugins the app uses: native code of its own, or of its packages (`native-plugins.ts`). */
  readonly plugins: readonly NativePlugin[];
  /** The files that bring what it uses of the browser, itself or in a package (`BROWSER_PARTS`). */
  readonly browserParts: readonly string[];
  /** The elements the app uses that Android has as libraries of their own (`native-elements.ts`). */
  readonly elements: readonly NativeElement[];
  /** Whether its styles leave room for the phone's status bar anywhere: `env(safe-area-inset-top)`. */
  readonly leavesRoom: boolean;
  /** The web fonts of the app, as files on this PC (`google-fonts.ts`, `own-fonts.ts`). */
  readonly fonts: readonly FontFile[];
}

/** The bundle's name when a build gives none. */
const DEFAULT_NAME = 'app';

/**
 * The compiled modules import the runtime by this name, which the bundle points at
 * `lynx/native-runtime.ts` (`resolve.alias`). A name rather than a path, as the modules sit in
 * folders of the app's own choosing.
 */
export const RUNTIME_PATH = 'auwla-native-runtime';

/** What `inspectNative` hands to `watchNative` so it reuses the compilation instead of compiling and bundling twice. */
export interface PreparedNative {
  readonly built: NativeBuild;
  readonly component: RootComponent;
  readonly application: Application;
  readonly app: CompiledApp;
  readonly localesCode?: string;
}

/** Build the app's Lynx bundle. */
export async function buildNative(options: NativeBuildOptions): Promise<NativeBuild> {
  return (await prepareNative(options, false)).built;
}

/**
 * Compile the app and run one shortened bundle pass to discover its native APIs, elements, network
 * use and locales, without building a second minified bundle that a watch session would discard.
 */
export async function inspectNative(options: NativeBuildOptions): Promise<PreparedNative> {
  return await prepareNative(options, true);
}

async function prepareNative(options: NativeBuildOptions, skipFinalBundle: boolean): Promise<PreparedNative> {
  const root = asOnDisk(options.root);
  const name = options.name ?? DEFAULT_NAME;
  const outDir = resolve(root, options.outDir ?? 'dist/native');
  const work = join(root, '.auwla', 'native');

  // 1. The root component, from the browser's entry.
  const component = findRootComponent(root, options.clientEntry);

  // 2. Compile, into `.auwla/native/` at the project's own paths. A fresh folder each build, so a
  //    removed module leaves nothing behind.
  const application = nativeApplication(options, component);
  const build = await application.build();
  const styles = stylesOf(build, root, options.clientEntry);
  const fonts = await fontsOf(styles, root);
  const compiled = compiledApp(build, root, styles, fonts, options.fontsGo);
  rmSync(work, { recursive: true, force: true });
  for (const [path, text] of compiled.files) {
    writeFile(join(work, path), text);
  }
  writeFonts(fonts, work, options.fontsGo);

  // 3. The page. The router comes with routes; the network with a server or with routes, as the
  //    router makes a `Request` for each page it prepares. An app with neither may still call
  //    another site's API, which only its bundle tells (4).
  const { router } = compiled;
  let network = options.server !== undefined || router;
  const entry = join(work, PAGE_ENTRY);
  const locales = join(work, LOCALES_MODULE);
  const writeEntry = (apis: readonly NativeApi[], browserParts: readonly string[]) => (
    writeFile(entry, pageOf(compiled, { options, component, work, network, apis, browserParts }))
  );
  const pluginFiles: PluginFiles = new Map();
  const bundle = () => bundleLynxPage({
    work,
    pluginFiles,
    entry,
    name,
    outDir,
    serverURL: options.serverURL ?? '',
    networkLog: options.networkLog === true,
    fingerprint: compiled.fingerprint,
    fontsInside: options.fontsGo === 'inside',
    quiet: options.quiet === true,
  });

  // 4. Bundle. What is left in the bundle says which native APIs the app and its packages use, which
  //    parts of a browser, and whether it needs the network after all; an app that uses any is bundled
  //    once more, with those in it. The parts its own code uses are known before.
  //    What an earlier build needed goes in from the start, but not its languages: which ones the
  //    app names is only told by a bundle without them.
  const expected = options.earlier?.apis.some((api) => api.name === 'locales') === true ? [] : options.earlier?.apis ?? [];
  network ||= options.earlier?.network === true;
  const expectedParts = [...new Set([...compiled.browserParts, ...options.earlier?.browserParts ?? []])];
  writeEntry(expected, expectedParts);
  const first = await bundle();
  const browserParts = [...new Set([...expectedParts, ...usedBrowserParts(first, true)])];
  const bundled = first + elementsOf(browserParts);
  const asking = bundled + usesByOtherNames(compiled.files);
  const used = usedNativeApis(asking, options.leaveOut);
  const apis = [...new Set([...expected, ...used])];
  const callsNetwork = !network && usesNetwork(bundled);
  const plugins = usedPlugins(bundled, pluginFiles, {
    root,
    work,
    ...(options.plugins === undefined ? {} : { allowed: options.plugins }),
    importers: (name) => [...compiled.files].filter(([, code]) => new RegExp(`["']${name}(?:/[^"']*)?["']`).test(code)).map(([path]) => authored(path)),
  });
  const localesCode = apis.some((api) => api.name === 'locales')
    ? await localesModule(namedLocales(bundled))
    : undefined;
  if (apis.length > expected.length || browserParts.length > expectedParts.length || callsNetwork) {
    network ||= callsNetwork;
    if (localesCode !== undefined) {
      writeFile(locales, localesCode);
    }
    if (!skipFinalBundle) {
      writeEntry(apis, browserParts);
      await bundle();
    }
  }

  // The desktop's fonts are beside the bundle, and so are its plugins.
  if (!skipFinalBundle && (options.fontsGo ?? 'beside') === 'beside') {
    await bundleDesktopPlugins(plugins, { work, outDir, writeFile });
  }

  const built: NativeBuild = {
    bundle: join(outDir, `${name}.bundle`),
    router,
    network,
    apis,
    permissions: neededPermissions(apis, asking, compiled.files),
    plugins,
    browserParts,
    elements: usedNativeElements(bundled + compiled.madeByCall, compiled.usedByStyles, compiled.drawsText),
    leavesRoom: compiled.leavesRoom,
    fonts,
  };
  return { built, component, application, app: compiled, ...(localesCode === undefined ? {} : { localesCode }) };
}

/** Put the web fonts where the page's styles name them, in the folder `work`. A host that has them apart is told of none. */
export function writeFonts(fonts: readonly FontFile[], work: string, fontsGo: FontPlace = 'beside'): void {
  if (fontsGo === 'apart' || fonts.length === 0) {
    return;
  }
  mkdirSync(join(work, FONTS_FOLDER), { recursive: true });
  fonts.forEach((font) => writeFileSync(join(work, fontFilePath(font)), fontBytes(font)));
}

/** The page's entry and the languages it carries, in the folder a build works in. */
export const PAGE_ENTRY = 'page.js';
export const LOCALES_MODULE = 'locales.js';

/** A tag that is no more than a box here, in a compiled template: `["optgroup",0,…`, or with attributes, `["embed",["src",…`. */
const PLAIN_IN_TEMPLATE = new RegExp(`\\[["'](${PLAIN_TAGS.join('|')})["'],\\s*(?:\\d|null|\\[)`, 'g');
/** Where the build has said so already: it builds again after each change. */
const toldOf = new Set<string>();

/**
 * Where an app has a tag that a native page has no counterpart for, as `src/Prices.auwla:12: <embed>`. What is in it
 * shows all the same, one below the other.
 */
export function tagsWithoutNative(output: Readonly<Record<string, string>>, root: string): string[] {
  return Object.entries(output).flatMap(([path, code]) => {
    const tags = new Set([...code.matchAll(PLAIN_IN_TEMPLATE)].map(([, tag]) => tag!));
    if (tags.size === 0) {
      return [];
    }
    const file = readPath(root, path);
    const source = join(resolve(root), file);
    const lines = existsSync(source) ? readFileSync(source, 'utf8').split('\n') : [];
    return [...tags].map((tag) => {
      const line = lines.findIndex((text) => new RegExp(`<${tag}\\b`).test(text));
      return `${file}${line === -1 ? '' : `:${line + 1}`}: <${tag}>`;
    });
  });
}

/** The one for a `<canvas>`, a part of which runs in the background thread (`elements/canvas/shots.ts`). */
const CANVAS_PART = 'elements/canvas/canvas.ts';

/** The one for what draws on a `<canvas>` with the graphics chip. */
const WEBGL_PART = 'elements/webgl/webgl.ts';

/** The one for `document.cookie`. */
const COOKIES_PART = 'lynx/saved/document-cookie.ts';

/**
 * What a browser has and few apps use, each with the file that brings it to a native page, and how its use shows: in the
 * app's compiled code, and in the finished bundle, which has its packages' code too. An app without it has none of it in
 * its bundle.
 *
 * Auwla's router names one of them as well, for a browser. `inBundle` is how a use shows that is not theirs.
 */
const BROWSER_PARTS: readonly { readonly file: string; readonly usedAs: RegExp; readonly inBundle?: RegExp }[] = [
  // In a template or made by a call, `["canvas",…`, or by the app's own code. A `Path2D` may be made in a module without one.
  { file: CANVAS_PART, usedAs: /\[["']canvas["']\s*[,\]]|["']?createElement["']?\s*[(),[\s]+["']canvas["']|\bPath2D\b/ },
  // By what it asks a canvas for. A library such as three.js looks at the names of the classes too.
  { file: WEBGL_PART, usedAs: /["'`](?:experimental-)?webgl2?["'`]|\bWebGL2?RenderingContext\b/ },
  { file: 'elements/table/table.ts', usedAs: HAS_TABLE },
  { file: 'elements/progress/progress.ts', usedAs: HAS_BAR },
  { file: 'lynx/saved/local-storage.ts', usedAs: /\blocalStorage\b/ },
  { file: 'lynx/web-platform/segmenter.ts', usedAs: /\bIntl\s*\.\s*Segmenter\b/ },
  { file: 'lynx/window/observers/intersection-observer.ts', usedAs: /\bIntersectionObserver\b/ },
  {
    file: 'lynx/window/observers/mutation-observer.ts',
    usedAs: /\bMutationObserver\b/,
    inBundle: /(?:(?<!\.)|\b(?:window|self|globalThis)\.)\bMutationObserver\b/,
  },
  // It has a half in each thread.
  { file: COOKIES_PART, usedAs: usesDocument('cookie') },
];

/** The files of `BROWSER_PARTS` that `code` needs: the app's own, or a whole bundle. */
export function usedBrowserParts(code: string, isBundle = false): string[] {
  const used = BROWSER_PARTS.filter(({ usedAs, inBundle = usedAs }) => (isBundle ? inBundle : usedAs).test(code)).map(({ file }) => file);
  // WebGL draws on a canvas, which a library makes in ways of its own: three.js passes the tag to a function.
  return used.includes(WEBGL_PART) && !used.includes(CANVAS_PART) ? [CANVAS_PART, ...used] : used;
}

/** The elements of ours that these parts of a browser make. */
const PART_ELEMENTS: Readonly<Record<string, string>> = { [CANVAS_PART]: 'auwla-canvas', [WEBGL_PART]: 'auwla-webgl' };

/**
 * What `parts` will have in the bundle for `usedNativeElements` and `usedNativeApis` to find. A part that only a package of
 * the app asks for, such as one for charts, is not in the first bundle yet, and what it needs of the phone has to be known.
 */
function elementsOf(parts: readonly string[]): string {
  return parts.flatMap((part) => (part in PART_ELEMENTS ? [`\n["${PART_ELEMENTS[part]}"]`] : [])).join('');
}

/** The one for the styles of a drawing, in a template, made by a call, or as a text (`drawsSvgText`). */
const DRAWING_STYLES_PART = 'elements/svg/drawing-styles.ts';

/** The one for what moves in a drawing. */
const SHAPE_MOTION_PART = 'elements/svg/shape-motion.ts';

/** The ones for the words in a drawing, on the desktop and on a phone. */
const DRAWN_WORDS_PART = 'elements/svg/desktop-words.ts';
const PHONE_WORDS_PART = 'elements/svg/phone-words.ts';

/** The ones for the pictures in a drawing, on the desktop and on a phone. */
const DRAWN_PICTURES_PART = 'elements/svg/pictures.ts';
const PHONE_PICTURES_PART = 'elements/svg/phone-pictures.ts';
const HAS_PICTURES_IN_DRAWINGS = /\[\s*["'`]image["'`]\s*[,\]]|<image\b/;

/** The one for how long an outline is, and how it is asked for: by an attribute, by code, or by a `transform-box`. */
const PATH_MEASURE_PART = 'elements/svg/path-measure.ts';
const MEASURES_PATHS = /\bpathLength\b|\bget(?:TotalLength|PointAtLength)\b|\btransform-?box\b/i;

/** The one for what the page works out of an element's styles. */
const LIVE_STYLES_PART = 'lynx/styles/live-styles.ts';

/** A variable in a sum or a move of an element's own `style`. */
const VARIABLE_IN_STYLE = new RegExp(`(?:(?<![\\w.-])(?:${SUMS})\\(|\\b(?:transform|translate|rotate|scale)["']?\\s*[:,=])[^;\`]{0,200}?\\bvar\\(`);

/**
 * Whether some styles are left to it: by the CSS, or by a sum or a variable of an element's own `style` that Lynx has
 * nothing for, or by a variable in the frames of its `animate()`.
 */
function leavesStyles({ notes: { sums, hints }, summed }: Pick<CssContext, 'notes' | 'summed'>, code: string): boolean {
  return (sums?.length ?? 0) > 0 || hints.some(({ moves }) => moves !== undefined)
    || VARIABLE_IN_STYLE.test(code) || writesSums(code, summed) || animatesByVariable(code);
}

/** The one for the gradients that depend on how large their box is. */
const GRADIENTS_PART = 'lynx/styles/gradients.ts';

/** The one for `confirm()` and `alert()`, whose calls the build rewrites (`waited-calls.ts`). */
const ASK_PART = 'elements/dialog/ask.ts';

/** The app as Auwla's compiler takes it for a native build. */
function nativeApplication(options: Pick<NativeBuildOptions, 'root' | 'server'>, component: RootComponent): Application {
  return createApplication({
    client: component.module,
    ...(options.server === undefined ? {} : {
      server: {
        entry: toProjectPath(options.server.entry),
        ...(options.server.folder === undefined ? {} : { folder: toProjectPath(options.server.folder) }),
      },
    }),
    host: withNativeFiles(fileSystemHost(resolve(options.root)), options.server),
    runtimePath: RUNTIME_PATH,
  });
}

/** A compiled app, as the files a Lynx bundle is made of. */
export interface CompiledApp {
  /** Each file's text, by its path in the folder the build works in. */
  readonly files: ReadonlyMap<string, string>;
  readonly router: boolean;
  /** Whether a page of the app loads its data with `$routed`. */
  readonly preparesPages: boolean;
  /** What the page has to know of the app's CSS. */
  readonly styles: CssNotes;
  /** Whether it has an `<input type="file">`, which the phone's picker is behind. */
  readonly picksFiles: boolean;
  /** Whether it has a drawing written as text (`innerHTML`). */
  readonly drawsText: boolean;
  /** Whether its styles leave room for the phone's status bar (`NativeBuild`). */
  readonly leavesRoom: boolean;
  /** What its styles do that takes an element of its own on Android (`native-elements.ts`). */
  readonly usedByStyles: UsedByStyles;
  /** The elements that no template has, as one would have them: `["svg"]`. */
  readonly madeByCall: string;
  /** The files of `BROWSER_PARTS` that it needs. */
  readonly browserParts: readonly string[];
  /** Whether it asks a server for data through Auwla's data layer. */
  readonly readsData: boolean;
  /** A short text that is another for each app whose code is another. */
  readonly fingerprint: string;
}

/**
 * The module with what the page has before the app's own styles: the web fonts of the app (`google-fonts.ts`), if the host does not
 * have those apart, and the first styles of the page.
 */
const FIRST_STYLES = 'first-styles.css';

/**
 * The app's `background` under all of the page, which a window of the desktop needs. A phone's window has that color itself, and
 * the page lies on it. Lynx's desktop engine paints white first, and once the window grew it paints only what a box is in.
 * The page knows the color (`lynx/layout/safe-area.ts`), and any that the app gives `body` wins over this.
 */
const DESKTOP_GROUND = `page{background-color:var(${GROUND_VARIABLE},transparent)}`;

/**
 * The weight of letters that no style gives one. A font with all weights begins at one of its own, which is a light one
 * for Space Grotesk: 300. The app's own styles win over this (`weightByAxis`, `css-companions.ts`).
 *
 * And what HTML's bold tags have (`lynx/styles/html.css`). `axes` is what the fonts need besides (`axesOf`,
 * `google-fonts.ts`).
 */
function firstWeights(axes: string): string {
  return `page{font-variation-settings:"wght" 400${axes};--aw-bold:"wght" 700${axes}}`;
}

/** The module with the pictures of `public/`, in an app without a server that names any. */
const PUBLIC_MODULE = 'public-files.js';

/** The styles of a compiled app, in `.auwla` files and in the CSS files it imports. */
export interface AppStyles {
  /** All of them, in the order a browser applies them, each with the file that it goes to. */
  readonly sheets: readonly (StylePiece & { readonly path: string })[];
  /** Where each CSS file goes that a module imports, by the module and by how it calls the file. */
  readonly imported: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Those that the browser's entry imports, `main.ts`, before the root component and after it. */
  readonly byEntry: { readonly before: readonly string[]; readonly after: readonly string[] };
  /** The module of that component, where the entry imports any. */
  readonly component?: string;
}

/** The styles of an app that the compiler made something of. */
export function stylesOf({ client }: ApplicationBuild, root: string, clientEntry?: string): AppStyles {
  const sheets: AppStyles['sheets'][number][] = [];
  const imported = new Map<string, ReadonlyMap<string, string>>();
  const byEntry: { before: string[]; after: string[] } = { before: [], after: [] };
  if (!client.ok) {
    return { sheets, imported, byEntry };
  }

  const known = new Set<string>();
  const add = ({ path, pieces }: StyleFile) => {
    if (!known.has(path)) {
      known.add(path);
      sheets.push(...pieces.map((piece) => ({ ...piece, path })));
    }
    return path;
  };
  const entry = clientEntry === undefined ? undefined : toProjectPath(clientEntry);
  const entryCode = entry === undefined ? '' : readFileSync(join(root, entry), 'utf8');
  const ofEntry = entry === undefined ? new Map<string, StyleFile>() : styleFilesOf(entryCode, entry, root);
  let component: string | undefined;
  if (ofEntry.size > 0) {
    // The native page has its own entry and mounts the component that this one does.
    const order = importedBy(entryCode);
    const { module } = findRootComponent(root, clientEntry!);
    component = module;
    const mounted = order.findIndex((specifier) => (importCandidates(specifier, entry!, ['.auwla']) ?? []).includes(module));
    for (const [specifier, file] of ofEntry) {
      const isBefore = order.indexOf(specifier) < mounted;
      byEntry[isBefore ? 'before' : 'after'].push(file.path);
      if (isBefore) {
        add(file);
      }
    }
  }

  const own = new Map(Object.entries(client.css ?? {}));
  const addOwn = (path: string, css: string) => {
    const source = join(root, readPath(root, path.replace(/\.css$/, '')));
    sheets.push({ path, source, css: withFilesAt(css, dirname(source), path, root) });
    own.delete(path);
  };
  // A module's styles are applied as it runs: after those of what it imports before them. The bundle has them so as well.
  const met = new Set<string>();
  const visit = (path: string) => {
    if (met.has(path)) {
      return;
    }
    met.add(path);
    const code = client.output[path]!;
    const files = styleFilesOf(code, path, root);
    if (files.size > 0) {
      imported.set(path, new Map([...files].map(([specifier, file]) => [specifier, file.path])));
    }
    for (const specifier of broughtBy(code)) {
      const file = files.get(specifier);
      if (file !== undefined) {
        add(file);
        continue;
      }
      const candidates = importCandidates(specifier, path, ['.auwla']) ?? [];
      const ownStyle = candidates.find((candidate) => own.has(candidate));
      if (ownStyle !== undefined) {
        addOwn(ownStyle, own.get(ownStyle)!);
        continue;
      }
      const module = candidates.find((candidate) => candidate in client.output);
      if (module !== undefined) {
        visit(module);
      }
    }
  };
  const first = clientEntry === undefined ? undefined : findRootComponent(root, clientEntry).module;
  [...(first !== undefined && first in client.output ? [first] : []), ...Object.keys(client.output)].forEach(visit);
  own.forEach((css, path) => addOwn(path, css));
  ofEntry.forEach((file) => add(file));
  return { sheets, imported, byEntry, ...(component === undefined ? {} : { component }) };
}

/** The web fonts of the app: its own and those it links to. */
export async function fontsOf({ sheets }: Pick<AppStyles, 'sheets'>, root: string): Promise<readonly FontFile[]> {
  const own = ownFonts(sheets, root);
  const linked = await projectFonts(root, sheets.map(({ css }) => css));
  return [...own, ...linked.filter(({ family }) => !own.some((font) => font.family === family))];
}

/**
 * An element that the compiler makes by a call, as it does for one with attributes that come from elsewhere:
 * `createSourceComponentValue("svg", { … })`. Every other is in a template.
 */
const MADE_BY_CALL = /\bcreate(?:Source)?ComponentValue\(\s*["']([a-z][\w-]*)["']/g;

/** `code` without its comments, which may name what the code does not use. Texts are left as they are. */
export function withoutComments(code: string): string {
  return code.replace(/(["'`])(?:\\[^]|(?!\1)[^\\])*\1|\/\/.*|\/\*[^]*?\*\//g, (part, quote?: string) => (quote === undefined ? ' ' : part));
}

/** The room a style leaves for the phone's status bar. */
const ROOM_AT_TOP = /\benv\(\s*safe-area-inset-top\b/;

/** What the compiler made of the app, as Lynx needs it. Throws the app's mistake when it has one. */
export function compiledApp(
  build: ApplicationBuild,
  root: string,
  { sheets: written, imported, byEntry, component }: AppStyles = stylesOf(build, root),
  fonts: readonly FontFile[] = [],
  fontsGo: FontPlace = 'beside',
): CompiledApp {
  const { client } = build;
  if (!client.ok) {
    const { error } = client;
    throw new Error(`auwla: the app did not compile for its native bundle.\n${readPath(root, error.path)}:${error.line}:${error.column}: ${error.message}`);
  }

  const untold = tagsWithoutNative(client.output, root).filter((place) => !toldOf.has(place));
  if (untold.length > 0) {
    untold.forEach((place) => toldOf.add(place));
    console.warn(`auwla: a native page has no element for these tags, and shows what is in them as plain boxes:\n  ${untold.join('\n  ')}`);
  }

  warnOfUnseen(written, root);

  // The compiled modules are free of side effects but for their CSS and the languages the page
  // carries, as the package of Lynx code declares its own (`package.json`): so the background
  // thread's build, which runs no component, leaves the app out instead of keeping modules it
  // never runs.
  // One that another imports only to have it run (`import './theme.auwla'`) is there for what it does.
  const files = new Map<string, string>();
  const paths = new Set([...Object.keys(client.output), ...Object.keys(client.css ?? {})]);
  const run = new Set<string>();
  let asks = false;
  for (const [path, code] of Object.entries(client.output)) {
    const waited = withWaitedCalls(code, path);
    asks ||= waited.asks;
    files.set(path, forLynx(waited.code, path, paths, root, imported.get(path)));
    for (const specifier of importsToRun(code)) {
      const module = (importCandidates(specifier, path, ['.auwla']) ?? []).find((candidate) => candidate in client.output);
      if (module !== undefined) {
        run.add(module);
      }
    }
  }
  files.set('package.json', `${JSON.stringify({ private: true, sideEffects: ['*.css', `./${LOCALES_MODULE}`, `./${PUBLIC_MODULE}`, ...run] }, null, 2)}\n`);
  const modules = Object.values(client.output).join('\n');
  const families = new Set(fonts.map(({ family }) => family));
  // On a phone nothing hovers. Only the desktop has its fonts beside the bundle, and its engine can't be told of the dark look.
  const isDesktop = fontsGo === 'beside';
  const plain = plainCss(written.map(({ css }) => withoutFaces(css, families))).map((css) => (isDesktop ? withSchemeOfPage(titleBarAsVariables(css)) : forFingers(titleBarAsVariables(css))));
  const scale = scaleOf(plain);
  const moved = easeBetweenSteps(movesTogether(withLastSteps(withoutLayers(plain, scale)), modules), modules);
  const together = isDesktop ? smoothShadows(moved) : moved;
  const sheets = written.map(({ path }, index) => [path, together[index]!] as const);
  const axes = axesOf(fonts);
  const context = cssContext(sheets.map(([, css]) => css), [...families], axes, modules, scale);
  const native = sheets.map(([path, css]) => [path, toLynxCss(css, context)] as const);
  // A file goes out together with what it took from others.
  native.forEach(([path, css]) => files.set(path, `${files.get(path) ?? ''}${css}\n`));
  // The native page mounts the root component itself, so that one brings what `main.ts` imports beside it.
  if (component !== undefined) {
    const importing = (styles: readonly string[]) => styles.map((style) => `import ${JSON.stringify(pathBetween(component, style))};\n`).join('');
    files.set(component, `${importing(byEntry.before)}${files.get(component) ?? ''}\n${importing(byEntry.after)}`);
  }

  const pictures = build.server === undefined ? publicPictures(modules, root) : [];
  if (pictures.length > 0) {
    files.set(PUBLIC_MODULE, publicFilesModule(pictures, root, packageFile('lynx/tree/media-address.ts')));
  }
  if (fonts.length > 0 || isDesktop) {
    files.set(FIRST_STYLES, [
      ...(isDesktop ? [DESKTOP_GROUND] : []),
      ...(fonts.length === 0 ? [] : [...(fontsGo === 'apart' ? [] : [fontStyles(fonts)]), firstWeights(axes)]),
      '',
    ].join('\n'));
  }

  // Those made by a call, written as the templates have them, so that both are found alike.
  const madeByCall = [...new Set([...modules.matchAll(MADE_BY_CALL)].map(([, tag]) => `["${tag}"]`))].join();
  const code = `${modules}\n${madeByCall}`;
  const draws = usedNativeElements(code, undefined, drawsSvgText(modules)).some(({ name }) => name === 'svg');
  // Those of the templates, and those in files that an `<img>` shows.
  const drawings = draws ? `${code}\n${drawingsOf(files.values(), root)}` : '';
  dropOtherSteps(context.notes, modules);
  const browserParts = [
    ...usedBrowserParts(code),
    ...(draws ? [DRAWING_STYLES_PART] : []),
    ...(draws && movesShapes(context.notes, modules) ? [SHAPE_MOTION_PART] : []),
    ...(HAS_WORDS_IN_DRAWINGS.test(drawings) ? [isDesktop ? DRAWN_WORDS_PART : PHONE_WORDS_PART] : []),
    ...(HAS_PICTURES_IN_DRAWINGS.test(drawings) ? [isDesktop ? DRAWN_PICTURES_PART : PHONE_PICTURES_PART] : []),
    ...(draws && MEASURES_PATHS.test(modules + JSON.stringify(context.notes.drawn ?? [])) ? [PATH_MEASURE_PART] : []),
    ...(leavesStyles(context, modules) ? [LIVE_STYLES_PART] : []),
    // Some only the page can write: those a rule leaves to it, and those in an element's own `style`.
    ...((context.notes.images?.length ?? 0) > 0 || /-gradient\(/.test(modules) ? [GRADIENTS_PART] : []),
    ...(asks ? [ASK_PART] : []),
  ];
  const readsData = /@auwla\/data\b/.test(code);
  const fingerprint = createHash('sha256').update(modules).digest('hex').slice(0, 16);
  const usedByStyles: UsedByStyles = {
    blurs: context.notes.hints.some(({ blur }) => blur !== undefined) || /\bbackdrop-?filter\b/i.test(modules),
    // An element's own `style` may say it too.
    tiles: native.some(([, css]) => laysTiles(css)) || /\bbackground-?size\b|\brepeating-\w+-gradient\(/i.test(modules),
  };
  return { usedByStyles, browserParts, readsData, fingerprint, files, router: code.includes('@auwla/router'), preparesPages: WAIT_FOR_FIRST_DATA.test(code), styles: context.notes, picksFiles: /["']type["']\s*[,:]\s*["']file["']/.test(code), drawsText: drawsSvgText(code), leavesRoom: ROOM_AT_TOP.test([...sheets.map(([, css]) => css), withoutComments(code)].join('\n')), madeByCall };
}

/** The text of the page's entry, for a compiled app in the folder `work`. */
export function pageOf({ files, router, preparesPages, styles, picksFiles, readsData }: CompiledApp, { options, component, work, network, apis, browserParts }: {
  readonly options: Pick<NativeBuildOptions, 'root' | 'name' | 'checks' | 'keepData'>;
  readonly component: RootComponent;
  readonly work: string;
  readonly network: boolean;
  readonly apis: readonly NativeApi[];
  readonly browserParts: readonly string[];
}): string {
  return pageEntry({
    name: options.name ?? DEFAULT_NAME,
    component: join(work, component.module),
    exportName: component.exportName,
    router,
    preparesPages,
    network,
    apis,
    locales: join(work, LOCALES_MODULE),
    styles,
    picksFiles,
    ...(files.has(FIRST_STYLES) ? { firstStyles: join(work, FIRST_STYLES) } : {}),
    ...(files.has(PUBLIC_MODULE) ? { publicFiles: join(work, PUBLIC_MODULE) } : {}),
    browserParts,
    ...(network && readsData && options.keepData !== false ? { dataVersion: typeof options.keepData === 'object' ? options.keepData.version : 1 } : {}),
    keepsPages: router && options.keepData !== false,
    ...(options.checks === undefined ? {} : { checks: asOnDisk(resolve(options.root, options.checks)) }),
  });
}

/** The module that exports the root component, as a project path, and the name it exports it by. */
export interface RootComponent {
  readonly module: string;
  readonly exportName: string;
}

/**
 * The component the browser's entry mounts, and the module it comes from:
 *
 *     import { App } from './App.auwla';
 *     mount('root', App);
 *
 * gives `./App.auwla` (as a project path) and `App`.
 */
export function findRootComponent(root: string, clientEntry: string): RootComponent {
  const entryFile = resolve(root, clientEntry);
  if (!existsSync(entryFile)) {
    throw new Error(`auwla: the client entry ${clientEntry} does not exist, so the native build has no app to build.`);
  }
  const source = readFileSync(entryFile, 'utf8');

  const mounted = /\bmount\(\s*(['"`])[^'"`]*\1\s*,\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(source);
  if (mounted === null) {
    throw new Error(
      `auwla: ${clientEntry} does not mount a component, so the native build cannot find the app. `
      + "A universal app's entry imports its root component and mounts it: `mount('root', App)`.",
    );
  }
  const local = mounted[2]!;

  // The import that brings the mounted name: `import { App }` or `import { Main as App }`.
  for (const statement of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*(['"])([^'"]+)\2/g)) {
    for (const specifier of statement[1]!.split(',')) {
      const [imported, alias] = specifier.trim().split(/\s+as\s+/).map((part) => part.trim());
      if ((alias ?? imported) === local && imported !== undefined) {
        const module = posix.normalize(posix.join(posix.dirname(toProjectPath(clientEntry)), statement[3]!));
        return { module: toProjectPath(module), exportName: imported };
      }
    }
  }

  throw new Error(
    `auwla: ${clientEntry} mounts ${local}, but does not import it from a module. `
    + `The native build needs the root component in its own module: \`import { ${local} } from './App.auwla'\`.`,
  );
}

/** A path inside the project as the compiler writes them: `./src/App.auwla`. */
function toProjectPath(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/^\.\//, '');
  return `./${normalized}`;
}

/**
 * A compiled module as the Lynx bundle needs it:
 *
 * - **No hydration.** A native page starts empty: there is no server HTML to adopt.
 * - **Pages load with the app** (`loadPagesWithTheApp`).
 * - **Imports of what the compiler did not write**, such as a picture beside the module, point at
 *   the project's own file: the module now sits in `.auwla/native/`, where the picture is not.
 */
function forLynx(code: string, path: string, compiled: ReadonlySet<string>, root: string, styles?: ReadonlyMap<string, string>): string {
  return withNativeImports(loadPagesWithTheApp(code), (specifier) => {
    const style = styles?.get(specifier);
    if (style !== undefined) {
      return pathBetween(path, style);
    }
    if (!/^\.\.?\//.test(specifier)) {
      return undefined;
    }
    // The compiler's own reading of the import: `./places` may be `./places.ts`, and so on.
    const candidates = importCandidates(specifier, path, ['.auwla']) ?? [];
    if (candidates.some((candidate) => compiled.has(candidate))) {
      return undefined;
    }
    return nativeFile(join(root, posix.normalize(posix.join(posix.dirname(path), specifier)))).replaceAll('\\', '/');
  });
}

/** How a module at `path` calls the file at `target`: `./theme.css`. */
function pathBetween(path: string, target: string): string {
  const way = posix.relative(posix.dirname(path), target);
  return way.startsWith('.') ? way : `./${way}`;
}

/** What a module waits with for the first pages' data, which only an app with a `$routed` does. */
const WAIT_FOR_FIRST_DATA = /\bawait\b.*\$prepareInitialRoute\(\)/;

/** What the generated page entry needs. */
interface PageEntry {
  readonly name: string;
  /** The compiled module exporting the root component, as a file. */
  readonly component: string;
  readonly exportName: string;
  readonly router: boolean;
  /** Whether a page of the app loads its data with `$routed`. */
  readonly preparesPages: boolean;
  readonly network: boolean;
  /** The native APIs the app uses. */
  readonly apis: readonly NativeApi[];
  /** What the page has to know of the app's CSS (`css-notes.ts`). */
  readonly styles: CssNotes;
  /** Whether it has an `<input type="file">`. */
  readonly picksFiles: boolean;
  /** The module with the styles before its own, as a file, if it needs any. */
  readonly firstStyles?: string;
  /** The module with the pictures of `public/`, as a file, if the page has to bring any. */
  readonly publicFiles?: string;
  /** The files that bring what it uses of the browser (`BROWSER_PARTS`). */
  readonly browserParts: readonly string[];
  /** The version of the data the page keeps, for one that keeps the last it showed. */
  readonly dataVersion?: number;
  /** Whether a page that is left may rest behind the next (`lynx/pages/kept-pages.ts`). */
  readonly keepsPages: boolean;
  /** The generated module with the languages the app names, for an app that uses `locales`. */
  readonly locales: string;
  /** The smoke tests' checks module, as a file. */
  readonly checks?: string;
}

/**
 * The page's entry: each half of `lynx/page.ts` in its own thread's branch. Lynx builds the entry
 * once for each thread with `__MAIN_THREAD__` and `__BACKGROUND__` set, so each build keeps only
 * its branch, and the background thread's build leaves out the app (`lynx/page.ts`).
 */
function pageEntry(entry: PageEntry): string {
  const ours = (path: string) => JSON.stringify(packageFile(path));
  const lines = [
    '// The Lynx page of the app, generated by @auwla/universal (`native-build.ts`).',
    '// The page code first: it brings the web platform the app\'s modules expect.',
    `import { renderPage, runBackground } from ${ours('lynx/page.ts')};`,
    // What a browser has for each tag, before the app's own styles, which win over these.
    `import ${ours('lynx/styles/html.css')};`,
  ];
  if (entry.firstStyles !== undefined) {
    lines.push(`import ${JSON.stringify(entry.firstStyles.replaceAll('\\', '/'))};`);
  }
  if (entry.publicFiles !== undefined) {
    lines.push(`import ${JSON.stringify(entry.publicFiles.replaceAll('\\', '/'))};`);
  }
  // What they add to the page is there before the app's modules too, which may use it as they load.
  for (const file of entry.browserParts) {
    lines.push(`import ${ours(file)};`);
  }
  for (const { name, install } of entry.apis) {
    lines.push(`import { ${install} } from ${ours(`apis/${name}/page.ts`)};`);
    if (name === 'locales') {
      lines.push(`import ${JSON.stringify(entry.locales.replaceAll('\\', '/'))};`);
    }
  }
  if (entry.router) {
    lines.push(`import { startRouter } from ${ours('lynx/pages/router.ts')};`);
  }
  if (entry.preparesPages) {
    lines.push(`import { prepareFirstPage } from ${ours('lynx/pages/first-page.ts')};`);
  }
  if (entry.network) {
    lines.push(`import { pageNetwork } from ${ours('lynx/network/main-thread.ts')};`);
    lines.push(`import { serveNetwork } from ${ours('lynx/network/background.ts')};`);
  }
  const usesCookies = entry.browserParts.includes(COOKIES_PART);
  if (usesCookies) {
    lines.push(`import { passCookies, startCookies } from ${ours('lynx/saved/document-cookie.ts')};`);
  }
  if (entry.dataVersion !== undefined) {
    lines.push("import { getActiveDataRuntime, reloadData } from '@auwla/data';", "import { answerText, rememberAnswer } from '@auwla/data/internal';", `import { keepData } from ${ours('lynx/saved/keep-data.ts')};`);
  }
  // A desktop's canvas asks the host too, for files of its pixels.
  const hasCanvas = entry.browserParts.includes(CANVAS_PART);
  const callsHost = entry.apis.length > 0 || hasCanvas;
  if (hasCanvas) {
    lines.push(`import { takeShot } from ${ours('elements/canvas/shots.ts')};`);
  }
  if (callsHost) {
    lines.push(`import { connectHostCalls } from ${ours('lynx/host/host-calls.ts')};`);
    lines.push(`import { serveHostCalls } from ${ours('lynx/host/background.ts')};`);
  }
  if (entry.picksFiles) {
    // The build finds the native API behind it by this (`native-apis.ts`).
    lines.push("import { pickFiles } from '@auwla/universal/files';", `import { setFilePicker } from ${ours('elements/form/fields.ts')};`);
  }
  if (entry.checks !== undefined) {
    lines.push(`import { checks } from ${JSON.stringify(entry.checks.replaceAll('\\', '/'))};`);
  }

  const app = [
    `name: ${JSON.stringify(entry.name)}`,
    // Loaded by the page once it has what the app's modules may ask for: the saved values, the phone's state.
    `App: () => require(${JSON.stringify(entry.component.replaceAll('\\', '/'))}).${entry.exportName}`,
    `checks: ${entry.checks === undefined ? '{}' : 'checks'}`,
    ...(entry.router ? ['router: startRouter'] : []),
    ...(entry.preparesPages ? ['prepareFirstPage'] : []),
    ...(Object.values(entry.styles).some((notes) => notes === true || notes.length > 0) ? [`styles: ${JSON.stringify(entry.styles)}`] : []),
    ...(entry.network ? ['network: pageNetwork'] : []),
    ...(usesCookies ? ['cookies: startCookies'] : []),
    ...(entry.keepsPages ? ['keepsPages: true'] : []),
    ...(entry.dataVersion === undefined ? [] : [`keepData: { start: keepData, runtime: getActiveDataRuntime, reload: reloadData, textOf: answerText, remember: rememberAnswer, version: ${entry.dataVersion} }`]),
    ...(callsHost ? ['hostCalls: connectHostCalls', `apis: { ${entry.apis.map(({ name, install }) => `'${name}': ${install}`).join(', ')} }`] : []),
  ];
  const background = [
    ...(entry.network ? ['network: serveNetwork'] : []),
    ...(callsHost ? ['apis: serveHostCalls'] : []),
    ...(hasCanvas ? ['ownApis: { shots: takeShot }'] : []),
    ...(usesCookies ? ['cookies: passCookies'] : []),
  ];
  lines.push(
    '',
    'if (__MAIN_THREAD__) {',
    ...(entry.picksFiles ? ['  setFilePicker(pickFiles);'] : []),
    `  renderPage({ ${app.join(', ')} });`,
    '}',
    '',
    'if (__BACKGROUND__) {',
    `  runBackground(${JSON.stringify(entry.name)}${background.length === 0 ? '' : `, { ${background.join(', ')} }`});`,
    '}',
    '',
  );
  return lines.join('\n');
}

/**
 * The module that gives the page the languages its app names, after American English, for the main thread
 * alone. Node knows them all (`apis/locales/locale-data.js`).
 */
async function localesModule(tags: readonly string[]): Promise<string> {
  const { localeData } = await import(pathToFileURL(packageFile('apis/locales/locale-data.js')).href) as { localeData(tags: readonly string[]): unknown[] };
  // A text that looks like a language may be none: `xx-XX`.
  const known = tags.filter((tag) => {
    try {
      return Intl.DateTimeFormat.supportedLocalesOf(tag).length > 0;
    } catch {
      return false;
    }
  });
  return [
    '// The languages the app names, generated by @auwla/universal (`native-build.ts`).',
    `import { setBundledLocales } from ${JSON.stringify(packageFile('lynx/locales/data.ts'))};`,
    'if (__MAIN_THREAD__) {',
    `  setBundledLocales(${JSON.stringify(localeData(['en-US', ...known]))});`,
    '}',
    '',
  ].join('\n');
}

/** What the bundling step needs. */
export interface LynxPageOptions {
  /** A folder of the build's own, which Rsbuild works in. */
  readonly work: string;
  /** The page's entry, which calls `lynx/page.ts` in each thread's branch. */
  readonly entry: string;
  /** The bundle's name: `<name>.bundle`. */
  readonly name: string;
  readonly outDir: string;
  readonly serverURL?: string;
  readonly networkLog?: boolean;
  /** Another for each app whose code is another, for the data it saves. */
  readonly fingerprint?: string;
  /** Gets where each plugin stands that the app's modules make (`native-plugins.ts`). */
  readonly pluginFiles?: PluginFiles;
  /** Whether the fonts go into the bundle, and not beside it (`FontPlace`). */
  readonly fontsInside?: boolean;
  /** Say only what went wrong. */
  readonly quiet?: boolean;
  /**
   * For a bundler that stays, and bundles again as files change (`native-watch.ts`): it remembers each
   * module, and leaves the code as long as it is, as making it short takes most of the time.
   */
  readonly stays?: boolean;
}

/**
 * The Lynx whose ways the page expects (`TEMPLATE_CSS_OPTIONS`): the first that takes `!important`, and lays out all that is used
 * here as it should. From 4.1 on, `flex: 1` and grid placements are read another way: see `wiki/native/style-engines.md` first.
 */
const ENGINE_VERSION = '3.9';

/**
 * The CSS behavior Auwla's styles expect, as options of Lynx's template plugin, which encodes the
 * bundle. Both are off by default.
 *
 * - `enableCSSInheritance` with `customCSSInheritanceList`: text inherits `font-family`, `color`,
 *   `font-size` and the other properties CSS inherits from its ancestors, as in a browser.
 *   Without it, a font set on the page never reaches the text.
 *   https://lynxjs.org/api/rspeedy/react-rsbuild-plugin.pluginreactlynxoptions.enablecssinheritance
 * - `enableCSSInvalidation`: a class change restyles the descendants a rule selects through it,
 *   as `.row.done .title` does. Without it, finishing a task restyles the row but not its title.
 *   https://lynxjs.org/api/rspeedy/react-rsbuild-plugin.pluginreactlynxoptions.enablecssinvalidation
 */
const TEMPLATE_CSS_OPTIONS = {
  enableCSSInheritance: true,
  /**
   * The text properties CSS itself inherits. Lynx's default list also passes `text-decoration`
   * down, which a browser never inherits; a strike set on a label shows without inheritance.
   */
  customCSSInheritanceList: [...INHERITED, RENEWAL_PROPERTY],
  enableCSSInvalidation: true,
  /**
   * The Lynx whose layout the page expects. The plugin's own, 3.2, keeps old mistakes for old pages: a text in
   * something with `display: none` was still drawn on Android, at the top left corner of the screen.
   */
  targetSdkVersion: ENGINE_VERSION,
  /**
   * `position: sticky` for whatever is in a scroller, however deep, as on the web. Without it, only a direct child of
   * the scroll view keeps to the edge, and the header of an app never is one.
   */
  enableNewSticky: true,
};

/**
 * How the engine is to run the page.
 * https://github.com/lynx-family/lynx/blob/develop/core/template_bundle/template_codec/binary_decoder/lynx_config.yml
 *
 * **Not `enableNewStylingPipeline`**, Lynx's newer way of working styles out. On a phone it ends animations that are under
 * way. Read `wiki/native/style-engines.md` before you turn it on: it has what broke, and all that has to be checked first.
 */
const PAGE_CONFIG = {
  enableEventHandleRefactor: true,
  // Lynx's own `fetch` gives a response body as a stream only with this on (`lynx/network/background.ts`).
  enableFetchAPIStandardStreaming: true,
  // An element's own `style` may read the safe area's sizes, which are CSS variables here (`lynx/layout/safe-area.ts`).
  enableCSSInlineVariables: true,
  // `@media` in the style sheets, which Lynx leaves out without this: above all `(prefers-color-scheme: dark)`, and
  // sizes such as `(min-width: 600px)`.
  enableCSSRule: true,
  // The buttons of a mouse by the web's numbers: 0 for the main one, 2 for the one that opens a menu.
  alignMouseEventWithW3C: true,
};

/**
 * What Lynx's plugin rewrites for ES2017 though the engine of the main thread, PrimJS, reads it: `name = value` and
 * `#name` in a class. Rewritten, each field of each object is a call of `Object.defineProperty`'s stand-in and each
 * private one a look in a `WeakMap`, in an engine that only interprets: opening a chat of 120 messages made 680,000 of
 * those calls.
 *
 * The rest of the plugin's list stays. PrimJS does not parse `??=`, `#name in object`, `static { }` and `\p{…}` in a
 * pattern. It parses `??` and `{ ...'text' }` and is wrong about them: `given ?? 'other'` is `null` for a `given` that is
 * `null`, once the bundle is bytecode, and the text's letters are left out. So test a name in a finished bundle, not
 * with `new Function`, before it joins this list.
 */
const READ_BY_THE_MAIN_THREAD: ReadonlySet<string> = new Set([
  'transform-class-properties',
  'transform-private-methods',
]);

/**
 * Bundle a Lynx page with Rsbuild and Lynx's plugins, into `<outDir>/<name>.bundle`. `buildNative`
 * bundles an app's page with it; the smoke checks bundle their network check's page. Gives the
 * JavaScript the bundle holds, with everything the app never runs already left out.
 */
export async function bundleLynxPage(options: LynxPageOptions): Promise<string> {
  const { rsbuild, scripts } = await lynxBundler(options);
  const result = await rsbuild.build();
  await result.close?.();
  return scripts.join('\n');
}

/** Rsbuild, set up to bundle a Lynx page. It leaves the JavaScript of each finished bundle in `scripts`. */
export async function lynxBundler(options: LynxPageOptions): Promise<{
  readonly rsbuild: import('@rsbuild/core').RsbuildInstance;
  readonly scripts: readonly string[];
}> {
  // Imported here, not at the top: a project without `universal: true` never loads them.
  const { createRsbuild } = await import('@rsbuild/core');
  const { pluginLynx } = await import('@lynx-js/rsbuild-plugin');
  const { pluginLynxConfig } = await import('@lynx-js/config-rsbuild-plugin');
  type RsbuildPlugin = import('@rsbuild/core').RsbuildPlugin;
  const work = asOnDisk(options.work);

  /**
   * Set `TEMPLATE_CSS_OPTIONS` on the bundle's template plugin. The vanilla Lynx plugin creates
   * one per entry, named `lynx:rsbuild:vanilla:template:<entry>`, and has no option of its own for
   * these (the React and Vue Lynx plugins do), so this adds them to the options it gives.
   */
  const pluginAuwlaLynxCss: RsbuildPlugin = {
    name: 'auwla:lynx-css',
    // The vanilla Lynx plugin adds the template plugins late, in its own `post` step; this plugin
    // is set up after it, and its step runs after that one.
    enforce: 'post',
    pre: ['lynx:rsbuild:vanilla'],
    setup(api) {
      api.modifyBundlerChain({
        order: 'post',
        handler(chain) {
          chain.plugin(`lynx:rsbuild:vanilla:template:${options.name}`).tap(([templateOptions, ...rest]) => {
            return [{ ...templateOptions, ...TEMPLATE_CSS_OPTIONS }, ...rest];
          });
        },
      });
    },
  };

  /**
   * Pass the compiled modules through the same JavaScript transform as the rest of the page. They
   * are plain JavaScript under the `.auwla` name, which Rsbuild's rule for scripts does not match,
   * so without this they reach Lynx as the compiler wrote them. Lynx's main thread does not parse
   * everything a browser does: the transform lowers syntax such as `??=`, which compiled code uses.
   */
  const pluginCompiledAuwla: RsbuildPlugin = {
    name: 'auwla:compiled-modules',
    setup(api) {
      api.modifyBundlerChain((chain) => {
        chain.module.rule('js').test(/\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|auwla)$/);
      });
    },
  };

  /**
   * Leave the syntax the main thread reads as it was written (`READ_BY_THE_MAIN_THREAD`). The background script keeps the
   * whole list: on an iPhone it runs in the system's own engine, which can be older.
   */
  const pluginMainThreadSyntax: RsbuildPlugin = {
    name: 'auwla:main-thread-syntax',
    // After the vanilla Lynx plugin, which gives each of the two scripts its own transform.
    enforce: 'post',
    pre: ['lynx:rsbuild:vanilla'],
    setup(api) {
      api.modifyBundlerChain({
        order: 'post',
        handler(chain, { CHAIN_ID }) {
          const scripts = chain.module.rule(CHAIN_ID.RULE.JS).oneOf(CHAIN_ID.ONE_OF.JS_MAIN);

          scripts.oneOf('vanilla:main-thread').use(CHAIN_ID.USE.SWC).tap((options) => {
            const include = (options.env?.include ?? []).filter((name: string) => !READ_BY_THE_MAIN_THREAD.has(name));

            return { ...options, env: { ...options.env, include } };
          });
        },
      });
    },
  };

  /** Have the runtime itself make native nodes of a compiled template too (`lynx/tree/native-markup.ts`). */
  const pluginNativeMarkup: RsbuildPlugin = {
    name: 'auwla:native-markup',
    setup(api) {
      api.modifyRspackConfig((config, { rspack }) => {
        (config.plugins ??= []).push(new rspack.NormalModuleReplacementPlugin(/^\.\/markup(?:\.[jt]s)?$/, (resource) => {
          if (/[\\/](?:@auwla[\\/])?runtime[\\/](?:dist|src)$/.test(resource.context)) {
            resource.request = join(LYNX_FOLDER, 'tree', 'native-markup.ts');
          }
        }));
      });
    },
  };

  /** Patterns that the engine can read, each made once (`patterns.ts`). Before Lynx's plugin sees any `\p{…}`. */
  const pluginPatterns: RsbuildPlugin = {
    name: 'auwla:patterns',
    setup(api) {
      api.transform({ test: /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|auwla)$/ }, ({ code, resourcePath }) => {
        return withPatternsKept(withDashesSpelledOut(code, resourcePath), resourcePath, (property) => classModule(property, work, writeFile));
      });
    },
  };

  /** Mark the names of the app's plugins, to find in the finished bundle which it uses (`native-plugins.ts`). */
  const pluginHostPlugins: RsbuildPlugin = {
    name: 'auwla:host-plugins',
    setup(api) {
      const found: PluginFiles = options.pluginFiles ?? new Map();
      // Before the transforms, which would write its calls another way.
      api.transform({ test: /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts|auwla)$/, order: 'pre' }, ({ code, resourcePath }) => {
        const file = relative(work, resourcePath);
        return markPlugins(code, resourcePath, found, file.startsWith('..') ? resourcePath : authored(file.replaceAll('\\', '/')));
      });
    },
  };

  /** Calls between modules go straight to the function (`plain-exports.ts`). Before the script is minified. */
  const pluginPlainExports: RsbuildPlugin = {
    name: 'auwla:plain-exports',
    setup(api) {
      api.processAssets({ stage: 'optimize' }, ({ assets, compilation, sources }) => {
        for (const [file, source] of Object.entries(assets)) {
          if (file.endsWith('.js')) {
            const code = source.source().toString();
            const plain = withPlainExports(code);
            if (plain !== code) {
              compilation.updateAsset(file, new sources.RawSource(plain));
            }
          }
        }
      });
    },
  };

  /** Keep the page's JavaScript once it is finished, before Lynx's plugin turns it into bytecode. */
  const scripts: string[] = [];
  const pluginKeepScripts: RsbuildPlugin = {
    name: 'auwla:keep-scripts',
    setup(api) {
      api.processAssets({ stage: 'optimize-size' }, ({ assets }) => {
        scripts.length = 0;
        for (const [file, source] of Object.entries(assets)) {
          if (file.endsWith('.js')) {
            scripts.push(source.source().toString());
          }
        }
      });
    },
  };

  const rsbuild = await createRsbuild({
    cwd: work,
    // The project's own Rsbuild config, if any, is not this bundle's.
    loadEnv: false,
    rsbuildConfig: {
      // Minified, as an app ships it; Rsbuild's command line sets this, its API leaves it to us.
      mode: 'production',
      logLevel: options.quiet === true ? 'error' : 'info',
      environments: { lynx: {} },
      resolve: {
        alias: { [RUNTIME_PATH]: join(LYNX_FOLDER, 'native-runtime.ts') },
      },
      source: {
        entry: { [options.name]: asOnDisk(options.entry) },
        // Transform what Lynx's main thread runs, wherever it is installed: this package's own code, and every package
        // the app uses. Rsbuild leaves packages as they are, and one line in them that the main thread cannot read
        // stops the whole build.
        include: [
          /[\\/]node_modules[\\/]/,
          LYNX_FOLDER,
          APIS_FOLDER,
          ELEMENTS_FOLDER,
          work,
        ],
        define: {
          // The app's server, for a host that names none when it opens the page (`lynx/page.ts`).
          __AUWLA_SERVER__: JSON.stringify(options.serverURL ?? ''),
          // Whose saved data this is (`lynx/saved/saved-data.ts`).
          __AUWLA_BUILD__: JSON.stringify(options.fingerprint ?? ''),
          // Log each request and socket of Lynx's own network (`lynx/network/background.ts`).
          __AUWLA_NETWORK_LOG__: JSON.stringify(options.networkLog === true),
        },
      },
      output: {
        // The desktop reads fonts from this folder, those of a canvas too (`apis/letters/desktop.js`).
        distPath: { root: options.outDir, font: FONTS_FOLDER },
        cleanDistPath: true,
        minify: options.stays === true ? false : { css: false },
        // Pictures go inside the bundle as data URLs. A bundle is one file the host loads from
        // disk or a phone downloads, so there is no server to fetch a picture from beside it.
        dataUriLimit: { image: Number.MAX_SAFE_INTEGER, font: options.fontsInside === true ? Number.MAX_SAFE_INTEGER : 0 },
      },
      performance: {
        chunkSplit: { strategy: 'all-in-one' },
        printFileSize: false,
      },
      tools: {
        lightningcssLoader: false,
        rspack: {
          // A bundle is one file for each thread, so what `import()` asks for is in it, and runs when it is first asked for.
          module: { parser: { javascript: { dynamicImportMode: 'eager' as const } } },
          ...(options.stays === true ? { cache: true, incremental: 'advance-silent' as const } : {}),
        },
      },
      plugins: [
        pluginLynx({ output: { filename: { bundle: '[name].bundle' } } }),
        pluginLynxConfig(PAGE_CONFIG),
        pluginAuwlaLynxCss,
        pluginPageEncoder,
        pluginMainThreadSyntax,
        pluginCompiledAuwla,
        pluginNativeMarkup,
        pluginHostPlugins,
        pluginPatterns,
        pluginPlainExports,
        pluginKeepScripts,
      ],
    },
  });

  return { rsbuild, scripts };
}

/** Write `text` to `file`, making its folder. */
export function writeFile(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
