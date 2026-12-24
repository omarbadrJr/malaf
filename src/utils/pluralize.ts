const numberFormatter = new Intl.NumberFormat('en-US');

export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : (plural ?? `${singular}s`);
}

export function formatCount(count: number, singular: string, plural?: string): string {
  return `${numberFormatter.format(count)} ${pluralize(count, singular, plural)}`;
}
