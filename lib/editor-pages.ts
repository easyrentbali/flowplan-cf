// The opened page endpoint can be newer than the sidebar snapshot. Use its
// metadata for editor commands rather than hiding actions until a later poll.
export function editorPages<T extends { id: string }>(known: T[], current?: T): T[] {
  if (!current) return known;
  const index = known.findIndex(page => page.id === current.id);
  if (index < 0) return [current, ...known];
  if (known[index] === current) return known;
  return known.map((page, at) => at === index ? current : page);
}
