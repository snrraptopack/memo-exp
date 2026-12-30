import { hostPlugin } from '@auwla/universal/plugin';

const torch = hostPlugin<{
  set(on: boolean): void;
}>('torch');

/** Whether this device has a torch. */
export const hasTorch = torch.isHere;

export function setTorch(on: boolean): Promise<void> {
  return torch.call('set', on);
}

/** Runs `changed` when the torch goes on or off, also from the phone's own menu. */
export function onTorch(changed: (on: boolean) => void): () => void {
  return torch.on('change', changed);
}
