export const hours = [0, 5, 9, 14, 18, 21, 24];
export function interval(hour: number) {
  const t = ((hour % 24) + 24) % 24;
  const i = hours.findIndex((h) => h > t) - 1;
  return { i, j: (i + 1) % (hours.length - 1), f: (t - hours[i]) / (hours[i + 1] - hours[i]) };
}
