export const drivers = ['Apex', 'Orchid', 'Pearl', 'Ruby', 'Solar', 'Volt'];

export const VEHICLES = [0, 4, 5, 6, 8, 9];
export const isDriver = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < drivers.length;

export function availableDrivers(roster: { driver: number }[], chosen: boolean[]) {
  const taken = new Set(roster.filter((_, i) => chosen[i]).map(d => d.driver));
  return drivers.map((_, i) => i).filter(i => !taken.has(i));
}
