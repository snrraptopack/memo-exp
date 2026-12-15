export type NewFile = { path: string; source: string; component?: string };

export function newFile(input: string, component: boolean, paths: string[]): NewFile | string {
  let name = input.trim().replace(/^\.\//, '');
  if (component && !name.includes('.')) name += '.auwla';
  if (!/^(?:[\w-]+\/)*[\w-][\w.-]*\.(auwla|tsx?|jsx?)$/.test(name)) {
    return 'Use a file name like Card.auwla, Panel.tsx or helpers.ts.';
  }
  const path = './' + name;
  if (paths.includes(path)) return name + ' already exists.';
  if (!component) return { path, source: '' };

  const match = name.match(/(?:^|\/)([A-Z]\w*)\.(auwla|tsx|jsx)$/);
  if (!match) return 'Start the component name with a capital letter, like Card or Card.tsx.';
  const tag = match[1];
  if (tag === 'App') return 'App is the entry component. Choose another name.';
  const auwla = name.endsWith('.auwla');
  const label = auwla ? `"${tag} · {clicks}"` : `${tag} · {clicks}`;
  const style = auwla ? `

<style>
  button { border-radius: 24px; }
</style>` : '';
  return {
    path,
    component: tag,
    source: `export function ${tag}() {
  let clicks = 0;
  return (
    <button onClick={() => clicks++}>
      ${label}
    </button>
  );
}${style}`,
  };
}
