import { componentInsertions, universalLanguage, type ComponentDefinitions } from './language.ts';

const names = ['View', 'Text', 'Pressable'] as const;

const components: ComponentDefinitions<typeof names[number]> = {
  View(alias) {
    return `
function ${alias}({ children }: { children?: JSX.Child }) {
  return <div>{children}</div>;
}`;
  },

  Text(alias) {
    return `
function ${alias}({ children }: { children?: string | number }) {
  return <span>{children}</span>;
}`;
  },

  Pressable(alias) {
    // A native button handles focus and keyboard activation. Auwla clears the
    // ref when its owner unmounts, so an event on a retired button is ignored.
    return `
function ${alias}({ children, onPress, disabled }: {
  children: JSX.Child;
  onPress: () => void;
  disabled?: boolean;
}) {
  let button: HTMLButtonElement | undefined;

  function press() {
    if (button?.isConnected && !disabled) {
      onPress();
    }
  }

  return <button ref={button} type="button" disabled={disabled} onClick={press}>{children}</button>;
}`;
  },
};

export const insertWebComponents = componentInsertions(names, components);

/** Opt in from a project's existing Auwla build configuration. */
export const universalWeb = universalLanguage(insertWebComponents);
