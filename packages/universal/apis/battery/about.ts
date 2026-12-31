import type { NativeApi } from '../api.ts';

export const battery: NativeApi = {
  name: 'battery',
  title: 'navigator.getBattery',
  usedAs: { members: ['getBattery'] },
  install: 'installBattery',
  javaClass: 'BatteryApi',
  swiftClass: 'BatteryApi',
  permissions: [],
};
