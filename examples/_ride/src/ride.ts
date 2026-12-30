/** The ride that goes on, as the bike would tell it. There is no bike here, so `goOn` makes it up. */
import { bike, type Mode } from './bike';

/** Where the way turns, and how far that is from the turn before it. */
export interface Turn {
  readonly side: 'left' | 'right';
  readonly metres: number;
}

/** The way home. */
const WAY: readonly Turn[] = [
  { side: 'left', metres: 198 },
  { side: 'right', metres: 640 },
  { side: 'left', metres: 420 },
  { side: 'right', metres: 1100 },
  { side: 'left', metres: 1642 },
];

/** The speed that the dial ends at, in km/h. */
export const FASTEST = 50;

/** How fast each way of riding goes, in km/h. */
const SPEED: Record<Mode, number> = { pedals: 16, eco: 21, performance: 32 };

/** How often the bike tells how it goes, in milliseconds. */
export const EVERY = 400;

/** Time goes faster here than on a real ride, so that the turns come. */
const HURRY = 3;

export const ride = {
  /** The bike turns, on the first page, until its rider sees the bars. */
  leaving: false,
  /** The ride is shown. */
  shown: false,
  paused: false,
  /** In km/h. */
  speed: 0,
  /** How far it went, in kilometres. */
  km: 0,
  /** Which turn comes next, and how far it still is, in metres. */
  turn: 0,
  metres: WAY[0]!.metres,
  /** How often the bike told, for a speed that is never quite the same. */
  told: 0,
};

/** Start a ride from the beginning. */
export function begin(): void {
  Object.assign(ride, { leaving: false, paused: false, speed: 0, km: 0, turn: 0, metres: WAY[0]!.metres, told: 0 });
  bike.unlocked = true;
}

/** The turn that comes next, or none at the end of the way. */
export function nextTurn(turn: number): Turn | undefined {
  return WAY[turn];
}

/** How far it is to the end of the way, in metres. */
export function farFromHome({ turn, metres }: Pick<typeof ride, 'turn' | 'metres'>): number {
  return WAY.slice(turn + 1).reduce((sum, next) => sum + next.metres, metres);
}

/** What the bike tells each time: its speed, and the way it made since. */
export function goOn(): void {
  ride.told++;
  // The motor helps up to a speed that the rider chose. Pedals alone have none.
  const most = bike.mode === 'pedals' ? FASTEST : bike.limit;
  const wanted = ride.paused || nextTurn(ride.turn) === undefined ? 0 : Math.min(SPEED[bike.mode], most) + Math.sin(ride.told / 6) * 1.6;
  const speed = ride.speed + (wanted - ride.speed) * 0.3;
  ride.speed = wanted === 0 && speed < 0.6 ? 0 : speed;

  const metres = (ride.speed / 3.6) * (EVERY / 1000) * HURRY;
  ride.km += metres / 1000;
  ride.metres -= metres;
  if (ride.metres <= 0) {
    ride.turn++;
    ride.metres = nextTurn(ride.turn)?.metres ?? 0;
  }
}
