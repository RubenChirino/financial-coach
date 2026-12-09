/**
 * Gantt lanes: each interval goes in the first lane that is free by its
 * start, so overlapping trips stack and the rest share one row. Bounds are
 * comparable values (ISO dates or numbers); `end` is inclusive.
 */
export function assignLanes<T extends { start: string | number; end: string | number }>(
  items: readonly T[],
): { lanes: { item: T; lane: number }[]; laneCount: number } {
  const order = items
    .map((item, i) => ({ item, i }))
    .sort((a, b) =>
      a.item.start < b.item.start ? -1 : a.item.start > b.item.start ? 1 : a.i - b.i,
    );
  const laneEnds: (string | number)[] = [];
  const lane = new Array<number>(items.length);
  for (const { item, i } of order) {
    let l = laneEnds.findIndex((end) => end < item.start);
    if (l === -1) {
      l = laneEnds.length;
      laneEnds.push(item.end);
    } else {
      laneEnds[l] = item.end;
    }
    lane[i] = l;
  }
  return {
    lanes: items.map((item, i) => ({ item, lane: lane[i] as number })),
    laneCount: laneEnds.length,
  };
}
