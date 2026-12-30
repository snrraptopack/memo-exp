/** Compile-only JSX assertions run by `bun run typecheck:jsx`. */
import type {} from '@auwla/compiler/jsx';

type Assert<T extends true> = T;
type IsAny<T> = 0 extends 1 & T ? true : false;
export type JSXIsNotAny = Assert<IsAny<JSX.Element> extends false ? true : false>;
export type InputPropsAreNotAny = Assert<
  IsAny<JSX.IntrinsicElements['input']> extends false ? true : false
>;
export type EveryHTMLTag = Assert<
  keyof HTMLElementTagNameMap extends keyof JSX.IntrinsicElements ? true : false
>;
export type EveryDeprecatedHTMLTag = Assert<
  keyof HTMLElementDeprecatedTagNameMap extends keyof JSX.IntrinsicElements ? true : false
>;
export type EverySVGTag = Assert<
  keyof SVGElementTagNameMap extends keyof JSX.IntrinsicElements ? true : false
>;
export type EveryMathMLTag = Assert<
  keyof MathMLElementTagNameMap extends keyof JSX.IntrinsicElements ? true : false
>;

export function platformJSXTypes() {
  const nestedClass = (
    <div class="workspace">
      <p>First</p>
      <p>Second</p>
    </div>
  );
  const input = (
    <input
      type="text"
      ref={(element) => element.select()}
      onInput={(event) => {
        const value: string = event.currentTarget.value;
        const native: InputEvent = event;
        return [value, native];
      }}
      onKeyDown={(event) => {
        const key: string = event.key;
        const native: KeyboardEvent = event;
        return [key, native, event.currentTarget.selectionStart];
      }}
    />
  );
  const button = (
    <button
      disabled
      onClick={(event) => {
        const native: MouseEvent = event;
        return [event.clientX, event.currentTarget.disabled, native];
      }}
    />
  );
  const form = (
    <form
      accept-charset="utf-8"
      onSubmit={(event) => {
        const native: SubmitEvent = event;
        return [event.submitter, event.currentTarget.elements, native];
      }}
    />
  );
  const svg = (
    <svg viewBox="0 0 24 24">
      <circle
        cx={12}
        cy={12}
        r={8}
        fill="red"
        onPointerDown={(event) => {
          const native: PointerEvent = event;
          return [event.pressure, event.currentTarget.cx.baseVal.value, native];
        }}
      />
    </svg>
  );
  const math = (
    <math>
      <mfrac>
        <mn>1</mn>
        <mn>2</mn>
      </mfrac>
    </math>
  );
  const attributes = (
    <textarea
      rows={4}
      maxLength={120}
      aria-label="Notes"
      data-row={2}
      class={['field', { active: true }, [null, false, 'nested']]}
      style={{ paddingTop: 12, 'background-color': 'white', '--accent': 'red' }}
    />
  );
  const customElement = <memoized-widget arbitrary="yes" payload={{ nested: true }} />;
  const slotted = (
    <TypedSlotPanel title="Panel">
      <h2 slot="header">Heading</h2>
      <p>Body</p>
    </TypedSlotPanel>
  );
  const component = ({ text }: { text: string }) => <p>{text}</p>;
  type ComponentReturnIsNotAny = Assert<IsAny<ReturnType<typeof component>> extends false ? true : false>;
  const typedReturn: ComponentReturnIsNotAny = true;
  const element: Node = component({ text: 'Typed component' });
  // @ts-expect-error JSX expressions cannot silently become any.
  const invalidElement: number = <div />;
  // @ts-expect-error Arbitrary objects are not renderable children.
  const invalidChild = <div>{{ arbitrary: true }}</div>;
  // @ts-expect-error Component props remain checked through ElementType.
  const invalidComponent = <TypedComponent count="wrong" />;
  // @ts-expect-error Element-specific properties must not leak between tags.
  const badDiv = <div rows={3} />;
  // @ts-expect-error Native event properties must retain their real types.
  const badKey = <input onKeyDown={(event) => { const key: number = event.key; return key; }} />;
  // @ts-expect-error A button is not a text input.
  const badButton = <button onClick={(event) => event.currentTarget.selectionStart} />;
  // @ts-expect-error Known tags no longer accept arbitrary misspelled attributes.
  const typo = <input placehoder="typo" />;
  // @ts-expect-error Ref callbacks receive the exact intrinsic element type.
  const badRef = <button ref={(element: HTMLInputElement) => element.select()} />;
  const pulled = <div onRefresh={async () => { await Promise.resolve(); }} />;
  const windowMenus = (
    <menu label="File">
      <menuitem label="New" shortcut="CmdOrCtrl+N" disabled={false} onSelect={() => {}} />
      <menu label="Recent">
        <menuitem label="Notes" />
      </menu>
    </menu>
  );
  // @ts-expect-error A window's menu shows its label, so an item has to have one.
  const namelessItem = <menuitem onSelect={() => {}} />;
  return [
    pulled,
    windowMenus,
    namelessItem,
    nestedClass,
    input,
    button,
    form,
    svg,
    math,
    attributes,
    customElement,
    slotted,
    badDiv,
    badKey,
    badButton,
    typo,
    badRef,
    typedReturn,
    element,
    invalidElement,
    invalidChild,
    invalidComponent,
  ];
}

function TypedComponent({ count }: { count: number }) {
  return <span>{count}</span>;
}

function TypedSlotPanel({ title }: { title: string }) {
  return <section aria-label={title}><slot name="header" /><slot /></section>;
}
