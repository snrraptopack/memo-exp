export const signalAvailabilities = ['active', 'unavailable', 'expired'] as const;
export type SignalAvailability = (typeof signalAvailabilities)[number];

export const availabilityLabels: Record<SignalAvailability, string> = {
  active: 'Active',
  unavailable: 'Unavailable',
  expired: 'Expired',
};

export function isSignalAvailability(value: unknown): value is SignalAvailability {
  return signalAvailabilities.some(status => status === value);
}
