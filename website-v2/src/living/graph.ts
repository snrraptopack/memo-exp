import type { Compilation } from './compiler.worker';

type Bindings = NonNullable<Compilation['bindings']>;
export type Output = { name: string; value: string; changed: boolean };

const svg = 'http://www.w3.org/2000/svg';

export function drawGraph(container: HTMLElement, bindings: Bindings, select: (path: string, start: number, end: number) => void) {
  const grid = document.createElement('div');
  grid.className = 'lc-grid';
  const lines = document.createElementNS(svg, 'svg');
  lines.setAttribute('viewBox', '0 0 1000 1000');
  lines.setAttribute('preserveAspectRatio', 'none');
  lines.setAttribute('aria-hidden', 'true');
  grid.appendChild(lines);
  const edges = document.createElementNS(svg, 'g');
  lines.appendChild(edges);

  const byId = new Map(bindings.map(binding => [binding.id, binding]));
  const depths = new Map<string, number>();
  function depth(id: string): number {
    const known = depths.get(id);
    if (known !== undefined) return known;
    // Stop at back edges in edited examples.
    depths.set(id, 0);
    const inputs = byId.get(id)?.dependencies.filter(key => byId.has(key)) ?? [];
    const level = inputs.length ? 1 + Math.max(...inputs.map(depth)) : 0;
    depths.set(id, level);
    return level;
  }

  const columns: Bindings[] = [];
  for (const binding of bindings) {
    (columns[depth(binding.id)] ??= []).push(binding);
  }
  grid.style.setProperty('--levels', String(columns.length));
  grid.style.setProperty('--rows', String(Math.max(1, ...columns.map(column => column.length))));
  const nodes = new Map<string, {
    x: number; y: number; button: HTMLButtonElement; value: HTMLElement; incoming: Map<string, SVGPathElement>;
  }>();
  for (const [i, column] of columns.entries()) {
    for (const [j, binding] of column.entries()) {
      const x = 1000 * (i + 0.5) / columns.length;
      const y = 300 * (j + 0.5) / column.length;
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--level', x / 10 + '%');
      button.style.setProperty('--row', y / 3 + '%');
      button.dataset.kind = binding.kind;
      const inputs = binding.dependencies.map(id => byId.get(id)?.name).filter(Boolean);
      button.title = binding.path.slice(2) + ' · ' + binding.kind + (inputs.length ? ' from ' + inputs.join(', ') : '');
      const name = document.createElement('span');
      name.textContent = binding.name;
      const value = document.createElement('strong');
      button.appendChild(name);
      button.appendChild(value);
      const range = binding.range;
      button.disabled = !range;
      if (range) button.onclick = () => select(binding.path, range[0], range[1]);
      nodes.set(binding.id, { x, y, button, value, incoming: new Map() });
      grid.appendChild(button);
    }
  }

  for (const binding of bindings) {
    const to = nodes.get(binding.id)!;
    for (const input of binding.dependencies) {
      const from = nodes.get(input);
      if (!from) continue;
      const path = document.createElementNS(svg, 'path');
      const middle = (from.x + to.x) / 2;
      // A direct dependency can skip an intermediate computation.
      const curve = depth(binding.id) - depth(input) > 1
        ? 'Q ' + middle + ' -112'
        : 'C ' + middle + ' ' + from.y + ' ' + middle + ' ' + to.y;
      path.setAttribute('d', 'M ' + from.x + ' ' + from.y + ' ' + curve + ' ' + to.x + ' ' + to.y);
      edges.appendChild(path);
      to.incoming.set(input, path);
    }
  }

  if (!bindings.length) grid.textContent = 'Declare a variable in a component to see its dependencies.';
  container.replaceChildren(grid);
  const pulses = new WeakMap<Element, Animation>();
  function pulse(element: Element, frames: Keyframe[], duration: number, delay: number) {
    pulses.get(element)?.cancel();
    pulses.set(element, element.animate(frames, { duration, delay }));
  }
  return (outputs: Output[]) => {
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const changed = new Set(outputs.filter(item => item.changed).map(item => item.name));
    for (const binding of bindings) {
      const node = nodes.get(binding.id)!;
      const output = outputs.find(item => item.name === binding.name);
      node.value.textContent = output?.value ?? '';
      if (!output?.changed) continue;
      const delay = motion ? depth(binding.id) * 95 : 0;
      pulse(node.button, [
        { background: 'var(--peach)', borderColor: 'var(--orange)', offset: 0 },
        { background: 'var(--peach)', borderColor: 'var(--orange)', offset: .55 },
        { background: 'var(--surface)' },
      ], 770, delay);
      if (motion) {
        for (const [input, path] of node.incoming) {
          if (!changed.has(byId.get(input)!.name)) continue;
          pulse(path, [
            { strokeDashoffset: '30', stroke: 'var(--orange)', strokeDasharray: '5 4' },
            { strokeDashoffset: '0', stroke: 'var(--orange)', strokeDasharray: '5 4' },
          ], 520, delay - 95);
        }
      }
    }
  };
}
