export function numberOption(key: string, fallback: number, min: number, max: number) {
  const raw = process.env[key]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isInteger(value) || value < min || value > max)
    throw new Error(`${key} must be an integer in the range ${min}–${max}`);
  return value;
}

function ids(key: string) {
  const raw = process.env[key]?.trim();
  if (!raw) return new Set<string>();
  const values = raw.split(',').map(s => s.trim());
  if (values.some(id => !/^[\w-]+$/.test(id)))
    throw new Error(`Invalid ${key}. Use comma-separated server IDs.`);
  return new Set(values);
}

export function config() {
  const env = process.env;
  const url = URL.parse(env.PANEL_URL ?? '');
  if (!url || url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))))
    throw new Error('PANEL_URL must be an HTTPS URL for the panel');
  if (!env.PANEL_API_KEY?.trim()) throw new Error('Set PANEL_API_KEY to your Client API key');
  const scope = env.SERVER_SCOPE ?? 'user';
  if (!['user', 'admin-all'].includes(scope)) throw new Error('SERVER_SCOPE must be user or admin-all');
  return {
    base: url.href.replace(/\/+$/, ''), key: env.PANEL_API_KEY.trim(), scope,
    include: ids('INCLUDE_SERVERS'), exclude: ids('EXCLUDE_SERVERS'),
    poll: numberOption('POLL_SECONDS', 15, 1, 600) * 1000,
    timeout: numberOption('TIMEOUT_MINUTES', 60, 1, 1440) * 60000,
    retries: numberOption('RETRIES', 1, 0, 5),
    delay: numberOption('RETRY_SECONDS', 60, 1, 3600) * 1000,
    keep: numberOption('KEEP_BACKUPS', 0, 0, 10000)
  };
}
export type Config = ReturnType<typeof config>;
