/**
 * What the page has to know of the app's CSS, beside the CSS itself. The build notes it as it rewrites the styles, and
 * `lynx/styles/style-notes.ts` finds in it what counts for an element.
 */
import type { MeasuredImages } from './css-gradients.ts';
import type { RowShares } from './css-rows.ts';
import type { SideHints } from './css-sides.ts';
import type { TableHints } from './css-tables.ts';
import type { GeneratedPlace, LeastInset } from '../shared/lynx-names.ts';
import type { Moves } from '../shared/moves.ts';
import type { Places } from '../shared/places.ts';
import type { RestRoom } from '../shared/scrolled-styles.ts';

/** What the page has to know of the app's CSS, beside the CSS itself. */
export interface CssNotes {
  readonly hints: StyleHint[];
  /** How much a tag and a class weigh, where that is not 1 and 3 (`css-weights.ts`). */
  readonly scale?: { readonly tag: number; readonly class: number };
  readonly colors?: ColorNote[];
  /** What the rules say of the drawings (`css-drawings.ts`). */
  drawn?: DrawnNote[];
  /** What the page itself says of words, `body { font-family: Inter }`, in an app that has some in a drawing. */
  pageWords?: Record<string, string>;
  /** The frames of the animations that shapes in a drawing have, by their names. */
  drawnSteps?: Record<string, DrawnStep[]>;
  readonly vars?: CssVarNote[];
  readonly scopedVars?: ScopedVars[];
  /** Whether the app draws something in the color of the words, which is a variable then (`css-companions.ts`). */
  followsColor?: true;
  /** The attributes some style selects by, and the class that stands for each. */
  readonly attributes: AttributeNote[];
  /** The places among siblings some style selects by: `first-child`, `nth-child(2)`. */
  readonly places: string[];
  /** What some style wants to stand before an element, `input:checked` in `input:checked + .chip` (`siblingsAsClasses`). */
  readonly siblings?: SiblingNote[];
  /** The rules for `::before` and `::after`. */
  readonly generated: GeneratedBox[];
  /** The widths, and apart from them the heights, in pixels, at which some `@media` begins or ends. */
  readonly breakpoints: { readonly of: 'width' | 'height'; readonly at: number }[];
  /** Each `color-scheme` that a style gives the page: with which of its classes, and whether only on a phone set to dark or light. */
  readonly schemes: { readonly classes: readonly string[]; readonly on?: 'dark' | 'light'; readonly scheme: 'dark' | 'light' }[];
  /** The classes by which an element changes the styles of those in it (`noteSurroundings`). */
  readonly around?: string[];
  /** What some `@container` asks of the size of a box, of a name or of any, each with the class for it (`css-containers.ts`). */
  containers?: { readonly name: string; readonly query: string; readonly className: string }[];
  /** The classes of the elements that a rule counts for while the mouse is over them, each as they stand together (`:hover`). */
  hovers?: (readonly string[])[];
  /** The `@media` that Lynx does not know, each with the class that the page has while it holds (`css-media.ts`). */
  medias?: { readonly query: string; readonly className: string }[];
  /** What elements are not: `.tab:not(.active)` (`css-states.ts`). */
  states?: StateNote[];
  /** Whether some style selects a field by its `placeholder` being seen (`:placeholder-shown`). */
  showsPlaceholder?: true;
  /** What they have in them: `.card:has(img)`. */
  has?: HasNote[];
  /** The classes that may give an element a color or a font of its own, or one to those in it (`noteInherited`). */
  readonly inherited?: { readonly own: string[]; readonly within: string[] };
  /** The sums that the page has to work out for an element with some classes, by the variable each goes in (`css-sums.ts`). */
  readonly sums?: { readonly classes: readonly string[]; readonly sums: Readonly<Record<string, string>> }[];
  /** The pictures that the page has to write for an element with some classes, or with none for the page itself (`css-gradients.ts`). */
  readonly images?: (MeasuredImages & { readonly classes: readonly string[] })[];
  /** The variables those depend on, and the ones in an element's own `style`. */
  moving?: readonly string[];
  /** Whether the hints say what boxes have beside their width (`css-sides.ts`). */
  sides?: true;
  /** Whether the hints say which sizes are parts of what is seen of a box that scrolls (`hasRooms`, `css-context.ts`). */
  rooms?: true;
  /** Each edge of the safe area that a style wants to be some pixels at least (`css-insets.ts`). */
  insets?: LeastInset[];
  /** In an app where things may lie in another order than they come in, the classes that may make a layer of an element (`noteLifts`, `css-layers.ts`). */
  lifts?: string[];
  /** In one with a `z-index` below 0, those that may paint something behind it (`notePaints`, there too). */
  paints?: string[];
  /** By which classes the old page lies over the new one, in place of under it (`css-transitions.ts`). */
  oldOver?: string[][];
  /** The classes that may give an element a background, where one page may have to hide another (`css-transitions.ts`). */
  backs?: string[];
}

/**
 * What a rule says that decides how an HTML element is built, and not only how it looks: a `<span>` is
 * words in a line, unless its class makes it a box (`lynx/layout/flow.ts`).
 */
export interface StyleHint extends SideHints, TableHints {
  /** The classes of the element the rule selects. */
  readonly classes: readonly string[];
  /** How much the rule weighs, where that is not what its classes say (`noteWeights`, `css-weights.ts`). */
  readonly weight?: number;
  /** Whether it is what the rule says with `!important`, which counts over all rules without, and over the element's own `style`. */
  readonly important?: true;
  /** The classes on what the element has to stand in, from the outside in: `.system span` has `[['system']]`. */
  readonly under?: readonly (readonly string[])[];
  /** `flex` is grid too: every child of either is a box of its own. */
  readonly display?: 'flex' | 'inline-flex' | 'block' | 'inline' | 'none';
  /** Whether what is in it stands in a column, where it is a flexbox. */
  readonly column?: boolean;
  /** Whether that goes from the end to the start, and whether what has no room in a row goes on in the next. */
  readonly reverse?: boolean;
  readonly wraps?: boolean;
  /** The `@media` condition this rule applies under, when it is inside one. */
  readonly media?: string;
  /** Which way it scrolls, for `overflow: auto`. */
  readonly scroll?: 'x' | 'y';
  /** How far it blurs what is behind it: `backdrop-filter` (`elements/blur/blur.ts`). Empty where a rule takes that back. */
  readonly blur?: string;
  /** Its sizes of so many percent, by their names, in an app that has boxes where those are parts of what is seen (`lynx/layout/rooms.ts`). */
  readonly parts?: Readonly<Record<string, string>>;
  /** Its `scroll-snap-type`, for a box that scrolls, and the `scroll-snap-align` and `scroll-snap-stop` of what it rests at. */
  readonly snapType?: string;
  readonly snapAlign?: string;
  readonly snapStop?: string;
  /** Its `scroll-padding` and its `scroll-margin`. */
  readonly restRoom?: RestRoom;
  /** Whether it has a size or an edge of its own, which words in a line do not. */
  readonly boxed?: true;
  /** Whether it is taken out of the line: `position: absolute`. False where a rule puts it back, as in wide windows. */
  readonly apart?: boolean;
  /** Where its rules put it, and the sizes they give it by what it is in, for a box out of the line (`lynx/layout/apart.ts`). */
  readonly placed?: Places;
  /** Whether it is out of the line for its words to be read aloud and not seen, one pixel large: Tailwind's `sr-only`. */
  readonly unseen?: true;
  /** Whether a `transition` moves it to another place, or to another size. */
  readonly glides?: boolean;
  /** Whether a box out of the line counts from this one by its `transform` or `filter`, as from one with a `position`. */
  readonly moved?: boolean;
  /** Whether it is see-through, by an `opacity` below 1. It is drawn over its plain neighbors then. */
  readonly pale?: boolean;
  /** Whether it has a `position`, and so is drawn over those that have none. */
  readonly layered?: boolean;
  readonly align?: string;
  /** A grid with as many columns as fit, each at least so many pixels wide. `stretch`: no more than it has children. */
  readonly columns?: { readonly least: number; readonly stretch?: true } | null;
  /** Its `background-size`, where some picture of the app has to be written for the size it has (`css-gradients.ts`). */
  readonly tile?: string;
  /** The space between its columns, in pixels. */
  readonly gap?: number;
  /** `text-transform`, which Lynx does not know: the page changes the words themselves. */
  readonly letters?: string;
  /** Where its `auto` margins put it across: `margin: 0 auto`, or `margin-left: auto`. */
  readonly across?: 'center' | 'end' | 'start';
  /** Whether it has a width of its own. */
  readonly wide?: true;
  /** Whether it has a height of its own. */
  readonly tall?: boolean;
  /** Whether that is `100%`. */
  readonly full?: boolean;
  /** Whether it is as wide and as tall as what it is in. */
  readonly fills?: true;
  /** Whether it has a least height of its own. */
  readonly heightAtLeast?: boolean;
  /** Its `aspect-ratio`, as its width divided by its height. False for `auto`. */
  readonly ratio?: number | false;
  /** Whether what is in it stands in a grid. */
  readonly grid?: true;
  /** Whether that grid is a column of flexbox here (`stackPlainGrids`). */
  readonly stack?: boolean;
  /** What each row of such a grid takes of its height, for one that has one. False where it is a grid again. */
  readonly rows?: RowShares | false;
  /** Its rows by a class of their own, which no rule says is the grid's (`joinLooseTracks`). They count over those. */
  readonly tracks?: RowShares['tracks'];
  /** The row that this one stands in, by its `grid-row`. */
  readonly row?: number;
  /** Where the things in a grid stand across it: its `justify-items`. Empty where the rule that makes it a grid says so. */
  readonly items?: string;
  /** Where this one does: its `justify-self`. */
  readonly self?: string;
  /** Its `align-self`, which is across in a column of flexbox, and down in a grid. */
  readonly selfDown?: string;
  readonly fit?: string;
  /** Its `touch-action`: which way a finger on it may scroll what it is in. */
  readonly touch?: string;
  /** Its padding above and below: a text field with some is that much taller. */
  readonly padTop?: string;
  readonly padBottom?: string;
  /** How thick its border is above and below, where some rule has one of more than a pixel: so much taller is a text field too. */
  readonly edgeTop?: string;
  readonly edgeBottom?: string;
  /** `appearance: none`: a checkbox that the app draws itself. */
  readonly plain?: true;
  /** Whether a `<summary>` has its triangle, where the rule says so: not with `list-style: none`. */
  readonly marker?: boolean;
  /** Its `clip-path`, where that has to be said anew for its size (`shared/clips.ts`). Empty where a rule takes that back. */
  readonly clip?: string;
  /** Its `border-radius`, where that may be more than its box has room for (`shared/round-corners.ts`). Another where a rule takes that back. */
  readonly corners?: string;
  /** Whether it has an edge all around, in an app with such corners. */
  readonly edge?: boolean;
  /** Its `object-position`, for a picture. */
  readonly position?: string;
  /** Whether some `@container` goes by its size, and its name. */
  readonly container?: boolean;
  readonly containerName?: string;
  /** How many lines its words have at most, `line-clamp`. 0 where a rule takes that back. */
  readonly lines?: number;
  /** Its `list-style-type`, `none` or a text in quotes, and whether its marker stands in the line (`elements/lists/`). */
  readonly list?: string;
  readonly listInside?: boolean;
  /** Whether this rule sets a `z-index`, so Lynxtron can hide it cleanly when its ancestor leaves. */
  readonly zIndex?: true;
  /** That `z-index`. */
  readonly level?: number;
  /** Whether it keeps to the top of what scrolls it: `position: sticky`. */
  readonly sticky?: boolean;
  /** Its `top`, in pixels, when that is not 0. */
  readonly top?: number;
  /** Whether it stands in the window: `position: fixed`. */
  readonly fixed?: boolean;
  /** What its rules say of `translate`, `rotate`, `scale` and `transform`, where its own `style` may say another (`css-moves.ts`). */
  readonly moves?: { readonly group: number; readonly said: Moves };
  /** Whether the steps of its animation ask for those (`css-moves.ts`), and in which group where its rules move it nowhere. */
  readonly plays?: true | number;
  /** Whether it is a layer of its own, by its `opacity` or `transform`. Only for an app that has something sticky or fixed. */
  readonly layer?: boolean;
}

/** A rule's `color`, used to resolve `currentColor` in Lynx `<svg>` elements (`lynx/styles/style-notes.ts`). */
export interface ColorNote {
  readonly classes: readonly string[];
  readonly weight?: number;
  readonly under?: readonly (readonly string[])[];
  readonly media?: string;
  readonly color: string;
  readonly important?: true;
}

/**
 * What a rule says of a drawing or of a shape in one: `.chart rect { fill: tomato }`. A tag is a class here too, `aw-rect`,
 * and so is that of the drawing, `aw-svg`.
 */
export interface DrawnNote extends Pick<StyleHint, 'classes' | 'under' | 'media'> {
  /** As CSS has it, in classes: a tag is a hundredth. */
  readonly weight: number;
  readonly said: Readonly<Record<string, string>>;
  readonly important?: true;
}

/** A frame of an animation, or several that say the same. */
export interface DrawnStep {
  /** From 0 to 1. */
  readonly at: readonly number[];
  readonly said: Readonly<Record<string, string>>;
  readonly easing?: string;
}

/** A `:root`/`page` custom property declaration, used to resolve `var(--x)` colors per active theme. */
export interface CssVarNote {
  readonly classes: readonly string[];
  readonly weight?: number;
  readonly media?: string;
  readonly name: string;
  readonly value: string;
}

/**
 * The variables that a rule sets on an element other than the page, `[data-theme="kiosk"] { --title-letters: uppercase }`:
 * only those that a `color` or a `text-transform` takes its value from, as the page has to know these itself.
 */
export interface ScopedVars extends Pick<StyleHint, 'classes' | 'weight' | 'under' | 'media'> {
  readonly vars: Readonly<Record<string, string>>;
  /** How many of the page's own (`vars`) are written before it. It may be for the page too: `[data-theme="dark"]`. */
  readonly after?: number;
}

/** A rule that gives an element one of them, by its `content`. */
export interface GeneratedBox {
  readonly place: GeneratedPlace;
  /** The classes of the element it is in, and what that has to stand in. */
  readonly classes: readonly string[];
  readonly weight?: number;
  readonly important?: true;
  readonly under?: readonly (readonly string[])[];
  readonly media?: string;
  /** Its words, or none where the rule takes the box away: each a text, or the name of the element's attribute that has it (`attr(data-count)`). */
  readonly content: readonly (string | { readonly attribute: string })[] | null;
}

/** The class for an element with an attribute, with this value where one is asked for. */
export interface AttributeNote {
  readonly name: string;
  readonly value: string | null;
  /** How the two compare, where that is not by being the same: `^=` for one that begins with it. */
  readonly by?: string;
  readonly className: string;
}

/** The class for an element that has all of some classes, and of each of the others not all. */
export interface StateNote {
  readonly className: string;
  readonly needs: readonly string[];
  readonly lacks: readonly (readonly string[])[];
  /** Whether it is about the page itself: `:root:not([data-theme="light"])`. */
  readonly isPage?: true;
}

/** How a step goes, a space, `>`, `+` or `~`, and the classes of the element it goes to. */
export type HasStep = readonly [by: string, ...classes: string[]];

/** The class for an element with some classes that has such another one in it, or after it. */
export interface HasNote {
  readonly className: string;
  readonly needs: readonly string[];
  /** The steps to one, in each of the ways that will do. */
  readonly ways: readonly (readonly HasStep[])[];
  /** Whether it is about the page itself: `body:has(.menu)`. */
  readonly isPage?: true;
}

/** An element that gives those after it a class. */
export interface SiblingNote {
  /** The classes it has. */
  readonly needs: readonly string[];
  /** Whether all that come after it get the class (`~`), or only the next one (`+`). */
  readonly anywhere: boolean;
  readonly className: string;
}

export function cssNotes(): CssNotes {
  return { hints: [], colors: [], vars: [], scopedVars: [], attributes: [], places: [], siblings: [], generated: [], breakpoints: [], schemes: [], sums: [], images: [], around: [], inherited: { own: [], within: [] } };
}
