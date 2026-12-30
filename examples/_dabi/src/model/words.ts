/** How the app says numbers and times. */

const NUMBERS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

export function thingsToday(count: number): string {
  return count === 1 ? 'One thing today' : `${NUMBERS[count] ?? count} things today`;
}

export function timeFor(minutes: number): string {
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = minutes / 60;
  return hours === 1 ? '1 hour' : `${hours} hours`;
}
