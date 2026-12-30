import { setTimeout as sleep } from 'node:timers/promises';
import type { Config } from './config.js';
import type { Send } from './discord.js';
import type { Mailer } from './email.js';
import { backupReport } from './email-template.js';
import { downloadArchive } from './archive.js';
import { panel, type Backup, type Store } from './panel.js';

export function reason(err: unknown) {
  return err instanceof Error ? err.message : 'Unknown error';
}

function inline(value: string) {
  return '`' + value.replace(/[\x00-\x1f`]/g, ' ').slice(0, 191) + '`';
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + (bytes === 1 ? ' byte' : ' bytes');
  const unit = Math.min(3, Math.floor(Math.log2(bytes) / 10));
  return Number((bytes / 1024 ** unit).toFixed(2)) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][unit];
}

export function duration(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 3600) + 'h', Math.floor(seconds / 60) % 60 + 'm', seconds % 60 + 's']
    .filter(part => !part.startsWith('0')).join(' ') || '0s';
}

export function archiveName(name: string, id: string, backup: Backup) {
  const slug = name.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 26);
  const time = Date.parse(backup.completed_at ?? '');
  const stamp = Number.isFinite(time) ? new Date(time).toISOString().slice(0,19).replace(/:/g,'').replace('T','-') + 'Z' : backup.uuid;
  return [slug, id, stamp].filter(Boolean).join('_').replace(/[^\w-]/g, '_') + '.tar.gz';
}

export function expired(rows: Backup[], keep: number, current: string) {
  if (!keep) return [];
  const managed = rows.filter(b => b.is_locked === false && b.is_successful === true &&
    b.completed_at && /^PAB-\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(b.name) &&
    /^[a-f0-9-]{36}$/i.test(b.uuid) && b.uuid !== current);
  return managed.sort((a,b) => b.name.localeCompare(a.name)).slice(keep - 1);
}

async function create(store: Store, c: Config) {
  let backup = await store.create('PAB-' + new Date().toISOString());
  const uuid = backup?.uuid;
  if (!uuid) throw new Error('The panel did not return a backup UUID');
  const signal = AbortSignal.timeout(c.timeout);
  try {
    while (!backup.completed_at) {
      await sleep(Math.min(c.poll, Math.floor(c.timeout / 2)), undefined, { signal });
      backup = await store.get(uuid, signal);
      if (backup?.uuid !== uuid) throw new Error('The returned backup UUID does not match the request');
    }
  } catch (err) {
    if (signal.aborted) throw new Error('Timed out. Check the status of backup ' + uuid);
    throw err;
  }
  return backup;
}

export async function run(c: Config, send: Send, dry = false, email?: Mailer) {
  const api = panel(c);
  let username: string | undefined;
  const servers = new Map((await api.servers()).map(s => [s.identifier, s]));
  const targets = [...servers.values()].filter(s =>
    (!c.include.size || c.include.has(s.identifier)) && !c.exclude.has(s.identifier));
  const missing = [...c.include].filter(id => !servers.has(id) && !c.exclude.has(id));
  if (!targets.length) throw new Error('No matching servers. Check your permissions and server filters.');
  let errors = 0, done = 0, skipped = 0, emailed = 0, totalBytes = 0;
  const start = Date.now();
  const count = targets.length;
  await send('info', dry ? 'Dry run started' : 'Backup run started',
    `**${count} ${count === 1 ? 'server' : 'servers'} queued**\n` +
    (dry ? 'Checking access and backup slots.' : email ? 'Email reports enabled.' : 'Panel storage only.'));
  if (missing.length) {
    errors++;
    await send('error', 'Servers not found', missing.join(', '));
  }
  for (const s of targets) {
    const label = `**Server name**  ${inline(s.name)}\n**Server ID**  ${inline(s.identifier)}`;
    try {
      const limit = s.feature_limits.backups;
      const store = api.backups(s.identifier);
      const status = s.status || (s.is_suspended && 'Suspended') ||
        (s.is_installing && 'Installing') || (s.is_transferring && 'Transferring');
      if (status || limit === 0) {
        skipped++;
        await send('warning', 'Server skipped', label + '\n\n' + (status || 'No backup slots allocated'));
        continue;
      }
      if (!Number.isInteger(limit) || limit < 0) throw new Error('Invalid backup quota');
      const since = Date.now();
      for (let attempt = 0; ; attempt++) {
        const rows = await store.list();
        if (rows.some(b => !b.completed_at)) throw new Error('Another backup is still pending');
        const used = rows.filter(b => b.is_successful !== false).length;
        if (used >= limit) throw new Error(`Backup quota reached (${used}/${limit}). Free up one backup slot.`);
        if (dry) {
          await send('info', 'Ready', label + `\nSlots used ${used}/${limit}`);
          done++;
          break;
        }
        const result = await create(store, c);
        if (result.is_successful !== true) {
          if (result.is_successful !== false || attempt >= c.retries)
            throw new Error('The panel could not confirm success for backup ' + result.uuid);
          await send('warning', 'Retry scheduled', label + `\n\nRetry **${attempt+1} of ${c.retries}** in ${duration(c.delay)}.`);
          await sleep(c.delay);
          continue;
        }
        done++;
        const elapsed = duration(Date.now() - since);
        totalBytes += result.bytes;
        const statusDetail = `${label}\n\n📦  **${fileSize(result.bytes)}**   ·   ⏱️  **${elapsed}**`;
        if (email) {
          username ??= (await api.username().catch(() => undefined)) || 'Unavailable';
          const filename = archiveName(s.name, s.identifier, result);
          let attachment;
          let downloadUrl: string | undefined;
          let issue = '';
          if (email.limitMiB > 0) {
            try {
              const archive = await downloadArchive(store, result, email.limitMiB, c.base.startsWith('http://'));
              attachment = { filename, content: Buffer.from(await archive.arrayBuffer()) };
            } catch (err) {
              issue = reason(err);
            }
            // A node can consume the first signed URL while fetching the attachment.
            if (attachment || result.bytes > email.limitMiB * 1048576) {
              const link = URL.parse(await store.downloadUrl(result.uuid).catch(() => ''));
              if (link?.protocol === 'https:' && !link.username && !link.password) {
                downloadUrl = link.href;
              }
            }
          }
          const report = backupReport({
            server: s.name, id: s.identifier,
            user: username + (s.server_owner ? ' (server owner)' : ' (API account)'),
            backup: result.name, uuid: result.uuid, completed: result.completed_at!,
            size: fileSize(result.bytes), duration: elapsed, checksum: result.checksum || 'Unavailable',
            filename: attachment?.filename, issue, downloadUrl
          });
          try {
            await email.send({ ...report, attachment });
            emailed++;
          } catch {
            errors++;
            await send('warning', 'Email delivery failed', statusDetail + '\nBackup saved on the panel. Cleanup skipped.');
            break;
          }
          if (issue) {
            errors++;
            console.warn('Attachment skipped', s.identifier, issue);
            await send('warning', 'Backup completed', statusDetail + '\nEmail sent without the attachment. Cleanup skipped.');
            break;
          }
        }
        await send('success', 'Backup completed', statusDetail + (email ? '\n\nEmail sent successfully.' : ''));
        try {
          const candidates = expired(rows, c.keep, result.uuid);
          if (!candidates.length) break;
          const latest = await store.list();
          if (!latest.some(b => b.uuid === result.uuid && b.completed_at && b.is_successful === true))
            throw new Error('Replacement backup missing. Cleanup cancelled.');
          const previous = new Set(candidates.map(b => b.uuid));
          for (const old of expired(latest, c.keep, result.uuid)) {
            if (!previous.has(old.uuid)) continue;
            await store.remove(old.uuid);
            console.log('Deleted old backup', s.identifier, old.uuid);
          }
        } catch (err) {
          errors++;
          await send('warning', 'Backup cleanup failed', label + '\n\n' + reason(err));
        }
        break;
      }
    } catch (err) {
      errors++;
      console.error(reason(err));
      await send('error', dry ? 'Dry run failed' : 'Backup error', label + (dry ? '\n' + reason(err) : '\nCheck the application logs.'));
    }
  }
  await send(errors ? 'error' : skipped ? 'warning' : 'success', dry ? 'Dry run complete' : 'Backup summary',
    [`### ${done} of ${count} ${count === 1 ? 'server' : 'servers'} ${dry ? 'ready' : 'backed up'}`,
      `Skipped  **${skipped}**   ·   Issues  **${errors}**`,
      ...(!dry && email ? [`Email reports  **${emailed} of ${done}**`] : []),
      '', (dry ? '' : `📦  **${fileSize(totalBytes)}**   ·   `) + `⏱️  **${duration(Date.now() - start)}**`
    ].join('\n'));
  return errors === 0;
}
