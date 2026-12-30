/** Browser JSX contracts derived from the platform DOM maps (`../jsx-types.ts`). Types only. */
import type { NativeFormAction } from '@auwla/runtime';
type Scalar = string | number | boolean | null | undefined;
type ClassValue = Scalar | Readonly<Record<string, Scalar>> | readonly ClassValue[];
type AttributeValue<T> = T extends number
  ? number | string | null
  : T extends string
    ? T | number | null
    : T | null;

// Reflected scalar properties provide tag-specific attributes. Methods and
// object-valued DOM internals are excluded; content-attribute exceptions follow.
type Properties<T> = {
  [
    P in keyof T as P extends string ? (T[P] extends Scalar ? P | Lowercase<P> : never) : never
  ]?: AttributeValue<T[P]>;
};

type Hyphenated<P extends string> = P extends `${infer First}${infer Rest}`
  ? `${First extends Lowercase<First> ? First : `-${Lowercase<First>}`}${Hyphenated<Rest>}`
  : P;

type CSSProperties = {
  [
    P in keyof CSSStyleDeclaration as P extends string
      ? CSSStyleDeclaration[P] extends string
        ? P | Hyphenated<P>
        : never
      : never
  ]?: string | number | null;
} & { [property: `--${string}`]: string | number | null | undefined };

// DOM event names are lowercase; JSX uses word boundaries such as onKeyDown.
// Families share one rule. Compound names below need an explicit spelling.
type EventFamily =
  | 'mouse'
  | 'pointer'
  | 'key'
  | 'touch'
  | 'drag'
  | 'animation'
  | 'transition'
  | 'composition';

type FamilyEventName<K extends string> = {
  [Prefix in EventFamily]: K extends `${Prefix}${infer Rest}`
    ? `${Capitalize<Prefix>}${Capitalize<Rest>}`
    : never;
}[EventFamily];

interface CompoundEventNames {
  dblclick: 'DblClick';
  focusin: 'FocusIn';
  focusout: 'FocusOut';
  beforeinput: 'BeforeInput';
  beforetoggle: 'BeforeToggle';
  contextmenu: 'ContextMenu';
  gotpointercapture: 'GotPointerCapture';
  lostpointercapture: 'LostPointerCapture';
  canplaythrough: 'CanPlayThrough';
  canplay: 'CanPlay';
  durationchange: 'DurationChange';
  loadeddata: 'LoadedData';
  loadedmetadata: 'LoadedMetadata';
  loadstart: 'LoadStart';
  ratechange: 'RateChange';
  timeupdate: 'TimeUpdate';
  volumechange: 'VolumeChange';
  selectionchange: 'SelectionChange';
  selectstart: 'SelectStart';
  scrollend: 'ScrollEnd';
  securitypolicyviolation: 'SecurityPolicyViolation';
  fullscreenchange: 'FullscreenChange';
  fullscreenerror: 'FullscreenError';
}

type EventName<K extends string> = K extends keyof CompoundEventNames
  ? CompoundEventNames[K]
  : [FamilyEventName<K>] extends [never]
    ? Capitalize<K>
    : FamilyEventName<K>;

type EventAttribute<K extends string> =
  | `on${EventName<K>}`
  | `on${Capitalize<K>}`
  | (K extends 'dblclick' ? 'onDoubleClick' : never);

// The element type `T` of these helpers is left unconstrained. Cloudflare's runtime types declare
// a global `Element` of their own, which merges with the DOM's and makes `HTMLSelectElement` and
// others no longer assignable to `Element`; a constraint would then fail for a Worker app's markup
// (`tests/jsx-types-workers`). Nothing here needs it: `T` is only mapped over and passed on.

// Preserve the platform event type while narrowing currentTarget to its tag.
type Handler<E extends Event, T> = {
  callback(event: E & { readonly currentTarget: T }): void;
}['callback'];

type GlobalEvents<T> = {
  [K in keyof GlobalEventHandlersEventMap as EventAttribute<K>]?: Handler<
    GlobalEventHandlersEventMap[K],
    T
  >;
};

// Some elements expose additional `on*` properties outside the global map.
type ElementEvents<T> = {
  [K in keyof T as K extends `on${infer Name}`
    ? Name extends string
      ? EventAttribute<Name>
      : never
    : never]?: NonNullable<T[K]> extends (this: infer _This, event: infer E) => unknown
    ? E extends Event
      ? Handler<E, T>
      : never
    : never;
};

type RefValue<T> =
  | T
  | null
  | undefined
  | false
  | ((element: T) => void | (() => void))
  | readonly RefValue<T>[];

type Common<T> = JSX.IntrinsicAttributes &
  GlobalEvents<T> &
  ElementEvents<T> & {
    children?: JSX.Child;
    // Both spellings use the framework's string/map/array class contract.
    class?: ClassValue;
    className?: ClassValue;
    style?: string | CSSProperties;
    ref?: RefValue<T>;
    /**
     * What the element does as it leaves, when a condition or a list removes it: a class it gets
     * while leaving, removed once the animations that class starts end (`leave="closing"`), or a
     * function whose promise it waits for (`leave={(element) => element.animate(…).finished}`).
     */
    leave?: string | ((element: T) => unknown) | null | false;
    /**
     * In a phone's app: run as the person pulls this box down at its top, for what is new. The sign
     * for it stays until the promise that this gives is done. The box scrolls (`overflow-y: auto`).
     * A browser never runs it.
     */
    onRefresh?: () => unknown;
    role?: string;
    [attribute: `data-${string}`]: Scalar;
    [attribute: `aria-${string}`]: Scalar;
    /** Custom hyphenated DOM events (e.g. `@swatch-picked` / `onSwatch-picked`). */
    [event: `on${string}-${string}`]: { callback(event: Event): void }['callback'] | undefined;
  };

type HTMLAttributes<T> = Common<T> &
  Properties<
    Omit<
      T,
      | 'style'
      | 'className'
      | 'download'
      | 'contentEditable'
      | 'action'
      | (T extends HTMLSelectElement ? 'value' : never)
    >
  > &
  (T extends HTMLSelectElement ? { value?: string | number | readonly string[] | null } : {}) & {
    action?: T extends HTMLFormElement ? string | number | null | NativeFormAction : never;
    for?: string;
    // Content attributes differ from a few reflected DOM property types.
    download?: string | boolean;
    contentEditable?: boolean | 'true' | 'false' | 'inherit' | 'plaintext-only';
    contenteditable?: boolean | 'true' | 'false' | 'inherit' | 'plaintext-only';
    'http-equiv'?: T extends HTMLMetaElement ? string : never;
    property?: T extends HTMLMetaElement ? string : never;
    'accept-charset'?: T extends HTMLFormElement ? string : never;
    popovertarget?: T extends HTMLButtonElement | HTMLInputElement ? string : never;
  } & (T extends HTMLMenuElement ? {
    /** The name of a window's menu, for a `<menu>` in `<head>`. */
    label?: string;
  } : {});

/** An item of a window's menu: `<menuitem label="New" shortcut="CmdOrCtrl+N" onSelect={…} />` in a `<menu label="File">` in `<head>`. */
interface MenuItemAttributes extends JSX.IntrinsicAttributes {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onSelect?: () => unknown;
}

type SVGPresentationAttributes = {
  [P in keyof CSSProperties as P extends string ? P | Hyphenated<P> : never]?: CSSProperties[P];
};

// SVG reflects several attributes as animated wrappers; JSX supplies their
// scalar content values instead of constructing those platform objects.
type SVGAnimatedValue =
  | SVGAnimatedLength
  | SVGAnimatedNumber
  | SVGAnimatedInteger
  | SVGAnimatedString
  | SVGAnimatedEnumeration
  | SVGAnimatedBoolean
  | SVGAnimatedRect
  | SVGAnimatedPreserveAspectRatio
  | SVGAnimatedLengthList
  | SVGAnimatedNumberList
  | SVGAnimatedTransformList;

type SVGAttributes<T> = Common<T> &
  SVGPresentationAttributes &
  Properties<Omit<T, 'style' | 'className'>> & {
    [P in keyof T as T[P] extends SVGAnimatedValue ? P : never]?: string | number;
  } & {
    fill?: string;
    stroke?: string;
    strokeWidth?: string | number;
    'stroke-width'?: string | number;
    strokeLinecap?: 'butt' | 'round' | 'square';
    strokeLinejoin?: 'miter' | 'round' | 'bevel';
    strokeDasharray?: string | number;
    fillRule?: 'nonzero' | 'evenodd';
    clipRule?: 'nonzero' | 'evenodd';
    opacity?: string | number;
    xmlns?: string;
    'xmlns:xlink'?: string;
    'xlink:href'?: string;
    d?: string;
    points?: string;
    transform?: string;
    fillOpacity?: string | number;
    strokeOpacity?: string | number;
    'fill-opacity'?: string | number;
    'stroke-opacity'?: string | number;
  };

export type DOMIntrinsicElements = {
  [K in Exclude<keyof HTMLElementTagNameMap, 'slot'>]: HTMLAttributes<HTMLElementTagNameMap[K]>;
} & {
  [
    K in Exclude<keyof HTMLElementDeprecatedTagNameMap, keyof HTMLElementTagNameMap>
  ]: HTMLAttributes<HTMLElementDeprecatedTagNameMap[K]>;
} & {
  menuitem: MenuItemAttributes;
} & {
  [K in Exclude<keyof SVGElementTagNameMap, keyof HTMLElementTagNameMap>]: SVGAttributes<
    SVGElementTagNameMap[K]
  >;
} & {
  [K in keyof MathMLElementTagNameMap]: Common<MathMLElementTagNameMap[K]> &
    Properties<Omit<MathMLElementTagNameMap[K], 'style' | 'className'>>;
};
