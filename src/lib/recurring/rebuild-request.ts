/** Past this size the list is sent as "rebuild every kept series" instead. */
const MAX_REBUILD_REQUEST_BYTES = 256 * 1024;

/**
 * The series a retry rebuilds, as named keys while they are few, else every
 * kept series: the same outcome, in a request that stays far under the
 * server's body limit however many undos failed.
 */
export function rebuildRequest(series: readonly string[]): readonly string[] | "kept" {
  return new TextEncoder().encode(JSON.stringify(series)).length > MAX_REBUILD_REQUEST_BYTES
    ? "kept"
    : series;
}
