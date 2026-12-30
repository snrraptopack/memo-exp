/** Bits of paper that fly from where something was finished. */
const COLOURS = ['#ffd21e', '#ff6b47', '#1c7c4a', '#a9d4ff', '#ffc4d6'];
const HOW_MANY = 18;
const FLIGHT = 800;

export interface Spark {
  id: number;
  x: number;
  y: number;
  toX: number;
  toY: number;
  turn: number;
  colour: string;
}

export const sparks: Spark[] = [];

let lastId = 0;

export function burstAt(x: number, y: number): void {
  const first = lastId + 1;
  for (let index = 0; index < HOW_MANY; index++) {
    const angle = (index / HOW_MANY) * Math.PI * 2;
    const reach = 70 + Math.random() * 90;
    sparks.push({
      id: ++lastId,
      x,
      y,
      toX: Math.cos(angle) * reach,
      toY: Math.sin(angle) * reach,
      turn: Math.random() * 540 - 270,
      colour: COLOURS[index % COLOURS.length]!,
    });
  }
  setTimeout(() => {
    const from = sparks.findIndex(({ id }) => id >= first);
    sparks.splice(from, HOW_MANY);
  }, FLIGHT);
}

/** Send a spark on its way, once it is on the page. */
export function fly({ toX, toY, turn }: Spark) {
  return (element: Element) => {
    element.animate([
      { transform: 'translate(0px, 0px) scale(0.4)', opacity: 1 },
      { transform: `translate(${toX}px, ${toY - 40}px) rotate(${turn}deg) scale(1)`, opacity: 1, offset: 0.55 },
      { transform: `translate(${toX * 1.1}px, ${toY + 90}px) rotate(${turn * 1.6}deg) scale(0.9)`, opacity: 0 },
    ], { duration: FLIGHT, easing: 'cubic-bezier(0.15, 0.7, 0.4, 1)', fill: 'forwards' });
  };
}
