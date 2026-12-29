/** The bike, as the app knows it. Kept on the device, so it is found as it was left. */

/** Who does the work: the rider, a little of the motor, or all of it. */
export type Mode = 'pedals' | 'eco' | 'performance';

const KEY = 'ride';

/** A bike as it comes from the shop. */
const NEW_BIKE = {
  name: 'Marlin',
  unlocked: false,
  lights: true,
  charging: false,
  /** How full the battery is, in percent. */
  battery: 24,
  /** How much the motor helps, from 0 to 5. */
  assist: 4,
  mode: 'eco' as Mode,
  /** The speed that the motor stops helping at, in km/h. */
  limit: 25,
  autoLock: true,
  sounds: true,
};

export type Bike = typeof NEW_BIKE;

/** Plain data. What shows it follows it, wherever it is changed. */
export const bike: Bike = { ...NEW_BIKE, ...kept() };

function kept(): Partial<Bike> {
  return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Bike>;
}

/** Keep the bike as it is now. */
export function keep(now: Bike): void {
  localStorage.setItem(KEY, JSON.stringify(now));
}

/** How far each way of riding went today, in kilometres, and how long it took, in minutes. */
export const today: readonly { readonly mode: Mode; readonly name: string; readonly km: number; readonly minutes: number }[] = [
  { mode: 'performance', name: 'Performance', km: 27, minutes: 148 },
  { mode: 'eco', name: 'Eco', km: 17, minutes: 134 },
  { mode: 'pedals', name: 'Pedals', km: 9, minutes: 98 },
];

/** How far one percent of the battery goes, in kilometres. */
const REACH: Record<Mode, number> = { pedals: 2.4, eco: 1.6, performance: 0.9 };

/** How far the bike still goes as it is ridden now. */
export function reach({ battery, mode }: Pick<Bike, 'battery' | 'mode'>): number {
  return Math.round(battery * REACH[mode]);
}
