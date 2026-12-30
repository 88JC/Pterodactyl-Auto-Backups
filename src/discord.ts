import { setTimeout as sleep } from 'node:timers/promises';

const colors = { info: 0x7289ff, success: 0x2dd4a1, warning: 0xffba49, error: 0xff586d };
type Level = keyof typeof colors;

export function payload(level: Level, title: string, detail: string) {
  const timestamp = Math.floor(Date.now() / 1000);
  return {
    flags: 32768,
    allowed_mentions: { parse: [] },
    components: [{
      type: 17, accent_color: colors[level],
      components: [
        { type: 10, content: `## ${title}` },
        { type: 14, divider: true, spacing: 1 },
        { type: 10, content: detail.slice(0, 3000) },
        { type: 10, content: `-# Pterodactyl Auto Backups  •  <t:${timestamp}:f>` }
      ]
    }]
  };
}

export function reporter(raw?: string) {
  const url = URL.parse(raw ?? '');
  if (raw && (!url || url.protocol !== 'https:' || url.hostname !== 'discord.com' ||
      url.username || url.password || !/^\/api\/(v\d+\/)?webhooks\/\d+\/[\w.-]+$/.test(url.pathname)))
    throw new Error('Invalid DISCORD_WEBHOOK_URL');
  url?.searchParams.set('with_components', 'true');
  url?.searchParams.set('wait', 'true');
  let failed = false;
  async function send(level: Level, title: string, detail: string) {
    console.log(new Date().toISOString(), level, title, detail.replaceAll('\n', ' | '));
    if (!url) return;
    const body = JSON.stringify(payload(level, title, detail));
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { 'Content-Type': 'application/json' }, body
        });
        if (res.ok) {
          await res.body?.cancel();
          return;
        }
        if (res.status === 429 && i < 2) {
          const data = await res.json().catch(() => null);
          const wait = Number(data?.retry_after ?? res.headers.get('retry-after'));
          if (wait > 0 && wait <= 60) {
            await sleep(Math.ceil(wait * 1000));
            continue;
          }
        }
        console.error('Discord HTTP', res.status);
        break;
      }
    } catch {
      console.error('Could not connect to the Discord webhook');
    }
    failed = true;
  }
  return { send, failed: () => failed };
}
export type Send = ReturnType<typeof reporter>['send'];
