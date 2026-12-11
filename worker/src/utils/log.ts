// One structured JSON line per event, so Workers Logs can filter by `event`
// and join on roomId/profileId. Keep fields flat and small.
export function logEvent(
  event: string,
  fields: Record<string, unknown> = {},
): void {
  console.log(JSON.stringify({ event, ...fields, ts: Date.now() }));
}
