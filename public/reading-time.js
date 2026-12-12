// A successful poll may retrieve an old measurement. Only the producer's
// timestamp tells us when the reading was taken.
export function staleLabel(data, now = Date.now()) {
  const age = now - Date.parse(data.observedAt);
  if (!Number.isFinite(age)) return data.lastSuccess ? 'Stale · saved copy' : 'Stale · time unknown';
  if (age < 0) return 'Stale · check clock';
  const minutes = Math.floor(age / 60000);
  if (!minutes) return 'Stale · under 1m';
  const duration = minutes < 60 ? minutes + 'm' : minutes < 1440 ? Math.floor(minutes / 60) + 'h' : Math.floor(minutes / 1440) + 'd';
  return 'Stale · ' + duration + ' ago';
}
