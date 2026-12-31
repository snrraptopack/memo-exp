/** The memory that a WebGL context writes its commands in (`elements/webgl/commands.ts`): it grows as a frame needs more. */
import { expect, it } from 'bun:test';
import { Commands, numberOf } from '../elements/webgl/commands.ts';

/** The commands of a batch: their numbers, and what follows each. */
function read(commands: ArrayBuffer): number[][] {
  const words = new Int32Array(commands);
  const found: number[][] = [];
  for (let at = 0; at < words.length; at += 2 + words[at + 1]!) found.push([words[at]!, ...words.subarray(at + 2, at + 2 + words[at + 1]!)]);
  return found;
}

it('keeps every command of a frame that needs more room than there was', () => {
  const list = new Commands(() => {});
  const number = numberOf('blendFuncSeparate');
  for (let index = 0; index < 5000; index++) list.add(number, index, 2, 3, 4);
  expect(read(list.take().commands)).toEqual(Array.from({ length: 5000 }, (_, index) => [number, index, 2, 3, 4]));
});

it('keeps the bytes of a command that needs more room than there was', () => {
  const list = new Commands(() => {});
  const number = numberOf('bufferData');
  const bytes = Uint8Array.from({ length: 40_000 }, (_, index) => index % 251);
  list.add(numberOf('clear'), 1);
  list.addBytes(number, [7, 8], bytes);
  const [, data] = read(list.take().commands);
  expect(data!.slice(0, 4)).toEqual([number, 7, 8, bytes.length]);
  expect(new Uint8Array(new Int32Array(data!.slice(4)).buffer)).toEqual(bytes);
});
