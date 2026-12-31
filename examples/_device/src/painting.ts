// One small painting for each thing a canvas can do, side by side, and what its pixels have to be.

/** How wide and high each painting is. */
export const CELL = 80;
export const ACROSS = 4;

type Pen = CanvasRenderingContext2D;

interface Painting {
  readonly name: string;
  readonly paint: (pen: Pen) => void;
  /** Places in it, each with its colour: red, green, blue, alpha. */
  readonly has: readonly (readonly [x: number, y: number, color: readonly number[]])[];
}

const RED = [239, 71, 111, 255];
const BLUE = [17, 138, 178, 255];
const NOTHING = [0, 0, 0, 0];

/** A small picture: red on the left, blue on the right, and its upper half lighter. */
function flag(): HTMLCanvasElement {
  const small = document.createElement('canvas');
  small.width = 16;
  small.height = 16;
  const pen = small.getContext('2d')!;
  pen.fillStyle = '#ef476f';
  pen.fillRect(0, 0, 8, 16);
  pen.fillStyle = '#118ab2';
  pen.fillRect(8, 0, 8, 16);
  pen.fillStyle = 'rgba(255, 255, 255, 0.5)';
  pen.fillRect(0, 0, 16, 8);
  return small;
}

function boxAndCircle(pen: Pen): void {
  pen.fillStyle = '#ef476f';
  pen.fillRect(10, 10, 40, 40);
  pen.fillStyle = '#118ab2';
  pen.beginPath();
  pen.arc(50, 50, 22, 0, Math.PI * 2);
  pen.fill();
}

/** Drawn on a canvas of its own first, as a mix that takes away reaches all of a canvas. */
function mixed(mix: GlobalCompositeOperation): (pen: Pen) => void {
  return (pen) => {
    const apart = document.createElement('canvas');
    apart.width = CELL;
    apart.height = CELL;
    const other = apart.getContext('2d')!;
    other.fillStyle = '#ef476f';
    other.fillRect(10, 10, 40, 40);
    other.globalCompositeOperation = mix;
    other.fillStyle = '#118ab2';
    other.fillRect(30, 30, 40, 40);
    pen.drawImage(apart, 0, 0);
  };
}

export const PAINTINGS: readonly Painting[] = [
  { name: 'shapes', paint: boxAndCircle, has: [[15, 15, RED], [55, 55, BLUE], [75, 10, NOTHING]] },
  {
    name: 'lines',
    paint: (pen) => {
      pen.strokeStyle = '#ef476f';
      pen.lineWidth = 8;
      pen.lineJoin = 'round';
      pen.lineCap = 'round';
      pen.beginPath();
      pen.moveTo(12, 66);
      pen.lineTo(40, 14);
      pen.lineTo(68, 66);
      pen.stroke();
      pen.strokeStyle = '#118ab2';
      pen.lineWidth = 4;
      pen.lineCap = 'butt';
      pen.setLineDash([10, 6]);
      pen.beginPath();
      pen.moveTo(4, 74);
      pen.lineTo(76, 74);
      pen.stroke();
    },
    has: [[40, 14, RED], [8, 74, BLUE], [17, 74, NOTHING]],
  },
  {
    name: 'linear',
    paint: (pen) => {
      const across = pen.createLinearGradient(10, 0, 70, 0);
      across.addColorStop(0, '#ff0000');
      across.addColorStop(1, '#0000ff');
      pen.fillStyle = across;
      pen.fillRect(5, 10, 70, 60);
    },
    has: [[6, 40, [255, 0, 0, 255]], [40, 40, [127, 0, 128, 255]], [73, 40, [0, 0, 255, 255]], [2, 40, NOTHING]],
  },
  {
    name: 'radial',
    paint: (pen) => {
      const round = pen.createRadialGradient(40, 40, 5, 40, 40, 35);
      round.addColorStop(0, '#ffd166');
      round.addColorStop(1, '#ef476f');
      pen.fillStyle = round;
      pen.beginPath();
      pen.arc(40, 40, 35, 0, Math.PI * 2);
      pen.fill();
    },
    has: [[40, 40, [255, 209, 102, 255]], [40, 7, [240, 80, 110, 255]], [2, 2, NOTHING]],
  },
  {
    name: 'conic',
    paint: (pen) => {
      const about = pen.createConicGradient(0, 40, 40);
      about.addColorStop(0, '#ff0000');
      about.addColorStop(0.5, '#0000ff');
      about.addColorStop(1, '#ff0000');
      pen.fillStyle = about;
      pen.fillRect(10, 10, 60, 60);
    },
    has: [[68, 41, [253, 0, 2, 255]], [12, 40, [0, 0, 255, 255]], [40, 68, [128, 0, 127, 255]]],
  },
  {
    name: 'words',
    paint: (pen) => {
      pen.fillStyle = '#17181c';
      pen.font = '700 22px sans-serif';
      pen.textAlign = 'center';
      pen.fillText('Ama', 40, 28);
      pen.font = 'italic 14px sans-serif';
      pen.fillText('squeezed a lot', 40, 48, 60);
      pen.strokeStyle = '#ef476f';
      pen.lineWidth = 1.5;
      pen.font = '700 24px sans-serif';
      pen.textBaseline = 'bottom';
      pen.strokeText('🌍 Hi', 40, 78);
    },
    has: [[2, 2, NOTHING]],
  },
  {
    name: 'words in a gradient',
    paint: (pen) => {
      const across = pen.createLinearGradient(0, 0, 80, 0);
      across.addColorStop(0, '#ef476f');
      across.addColorStop(1, '#118ab2');
      pen.fillStyle = across;
      pen.font = '900 40px sans-serif';
      pen.textBaseline = 'middle';
      pen.fillText('HHH', 0, 40, 80);
    },
    has: [[2, 2, NOTHING]],
  },
  {
    name: 'shadow',
    paint: (pen) => {
      pen.shadowColor = 'rgba(0, 0, 0, 1)';
      pen.shadowOffsetX = 12;
      pen.shadowOffsetY = 12;
      pen.shadowBlur = 0;
      pen.fillStyle = '#ffd166';
      pen.fillRect(8, 8, 30, 30);
      pen.shadowBlur = 8;
      pen.fillStyle = '#118ab2';
      pen.beginPath();
      pen.arc(54, 54, 10, 0, Math.PI * 2);
      pen.fill();
    },
    has: [[10, 10, [255, 209, 102, 255]], [44, 20, [0, 0, 0, 255]], [20, 44, [0, 0, 0, 255]], [10, 44, NOTHING]],
  },
  {
    name: 'clip',
    paint: (pen) => {
      pen.beginPath();
      pen.arc(40, 40, 30, 0, Math.PI * 2);
      pen.clip();
      pen.fillStyle = '#ef476f';
      pen.fillRect(0, 0, 80, 40);
      pen.fillStyle = '#118ab2';
      pen.fillRect(0, 40, 80, 40);
    },
    has: [[40, 20, RED], [40, 60, BLUE], [4, 4, NOTHING]],
  },
  {
    name: 'turned',
    paint: (pen) => {
      pen.translate(40, 40);
      pen.rotate(Math.PI / 4);
      pen.scale(1, 0.5);
      pen.fillStyle = '#ef476f';
      pen.fillRect(-30, -30, 60, 60);
    },
    has: [[40, 40, RED], [58, 58, RED], [22, 58, NOTHING]],
  },
  {
    name: 'see through',
    paint: (pen) => {
      pen.globalAlpha = 0.5;
      pen.fillStyle = '#ff0000';
      pen.fillRect(10, 10, 40, 40);
      pen.fillStyle = '#0000ff';
      pen.fillRect(30, 30, 40, 40);
    },
    has: [[15, 15, [255, 0, 0, 128]], [40, 40, [85, 0, 170, 191]]],
  },
  { name: 'source-in', paint: mixed('source-in'), has: [[15, 15, NOTHING], [40, 40, BLUE], [65, 65, NOTHING]] },
  { name: 'destination-over', paint: mixed('destination-over'), has: [[15, 15, RED], [40, 40, RED], [65, 65, BLUE]] },
  { name: 'xor', paint: mixed('xor'), has: [[15, 15, RED], [40, 40, NOTHING], [65, 65, BLUE]] },
  { name: 'multiply', paint: mixed('multiply'), has: [[15, 15, RED], [40, 40, [16, 38, 77, 255]], [65, 65, BLUE]] },
  {
    name: 'picture',
    paint: (pen) => {
      pen.imageSmoothingEnabled = false;
      pen.drawImage(flag(), 10, 10, 40, 40);
      // Only its lower right part.
      pen.drawImage(flag(), 8, 8, 8, 8, 55, 55, 20, 20);
    },
    has: [[15, 15, [247, 163, 183, 255]], [15, 45, RED], [45, 45, BLUE], [60, 60, BLUE], [52, 52, NOTHING]],
  },
  {
    name: 'pattern',
    paint: (pen) => {
      pen.fillStyle = pen.createPattern(flag(), 'repeat')!;
      pen.fillRect(0, 0, 80, 40);
      pen.fillStyle = pen.createPattern(flag(), 'repeat-x')!;
      pen.translate(0, 48);
      pen.fillRect(0, 0, 80, 32);
    },
    has: [[4, 12, RED], [28, 28, BLUE], [20, 12, RED], [68, 60, RED], [68, 72, NOTHING]],
  },
  {
    name: 'pixels',
    paint: (pen) => {
      const { a: scale, e: left, f: top } = pen.getTransform();
      const image = pen.createImageData(40, 40);
      for (let at = 0; at < image.data.length; at += 4) {
        const row = Math.floor(at / 4 / 40);
        image.data.set(row < 20 ? [239, 71, 111, 255] : [0, 0, 255, 128], at);
      }
      pen.putImageData(image, left + 20 * scale, top + 20 * scale);
    },
    has: [[25, 25, RED], [25, 50, [0, 0, 255, 128]], [10, 10, NOTHING]],
  },
  {
    name: 'holes',
    paint: (pen) => {
      pen.fillStyle = '#118ab2';
      pen.beginPath();
      pen.rect(10, 10, 60, 60);
      pen.rect(25, 25, 30, 30);
      pen.fill('evenodd');
      pen.clearRect(60, 60, 10, 10);
    },
    has: [[15, 15, BLUE], [40, 40, NOTHING], [65, 65, NOTHING]],
  },
  {
    name: 'curves',
    paint: (pen) => {
      pen.fillStyle = '#06d6a0';
      pen.beginPath();
      pen.moveTo(40, 70);
      pen.bezierCurveTo(-10, 30, 30, 0, 40, 28);
      pen.bezierCurveTo(50, 0, 90, 30, 40, 70);
      pen.fill();
      pen.strokeStyle = '#17181c';
      pen.beginPath();
      pen.moveTo(10, 74);
      pen.quadraticCurveTo(40, 60, 70, 74);
      pen.stroke();
    },
    has: [[40, 45, [6, 214, 160, 255]], [4, 70, NOTHING]],
  },
];

/** Paint all of them on `canvas`, and say what is not as it has to be. */
export function paintAll(canvas: HTMLCanvasElement): string {
  const rows = Math.ceil(PAINTINGS.length / ACROSS);
  canvas.width = CELL * ACROSS;
  canvas.height = CELL * rows;
  const pen = canvas.getContext('2d')!;
  PAINTINGS.forEach(({ paint }, index) => {
    pen.save();
    pen.translate((index % ACROSS) * CELL, Math.floor(index / ACROSS) * CELL);
    pen.beginPath();
    paint(pen);
    pen.restore();
  });

  const wrong = PAINTINGS.flatMap(({ name, has }, index) => has.flatMap(([x, y, color]) => {
    const { data } = pen.getImageData((index % ACROSS) * CELL + x, Math.floor(index / ACROSS) * CELL + y, 1, 1);
    // A colour is rounded in more than one way.
    return [...data].every((part, at) => Math.abs(part - color[at]!) <= 6) ? [] : [`${name} at ${x} ${y}: ${[...data].join()}`];
  }));
  pen.font = '16px sans-serif';
  if (!(pen.measureText('Good morning').width > pen.measureText('Good').width * 2)) {
    wrong.push('the width of words');
  }
  if (!canvas.toDataURL('image/jpeg', 0.5).startsWith('data:image/jpeg;base64,/9j/')) {
    wrong.push('its JPEG');
  }
  return wrong.length === 0 ? `All ${PAINTINGS.length} are right` : wrong.join('; ');
}

/** Load the picture that a canvas makes of itself, and draw it on another: what `new Image()` and the host do together. */
export async function paintCopy(from: HTMLCanvasElement, to: HTMLCanvasElement): Promise<string> {
  const picture = new Image();
  picture.src = from.toDataURL();
  await picture.decode();
  to.width = 160;
  to.height = 200;
  const pen = to.getContext('2d')!;
  pen.drawImage(picture, 0, 0, 160, 200);
  const [red, green, blue] = pen.getImageData(7, 7, 1, 1).data;
  return `The copy of ${picture.naturalWidth} × ${picture.naturalHeight} has ${[red, green, blue].join()}`;
}
