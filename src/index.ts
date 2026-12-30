import { existsSync } from 'node:fs';
import { Cron } from 'croner';
import { config } from './config.js';
import { reporter } from './discord.js';
import { mailer } from './email.js';
import { run, reason } from './run.js';

async function main() {
  if (existsSync('.env')) process.loadEnvFile();
  const mode = process.argv[2];
  if (process.argv.length > 3 || (mode && !['--once','--dry-run','--test-webhook','--test-email'].includes(mode)))
    throw new Error('Unknown option');
  const dry = mode === '--dry-run';
  if (mode === '--test-email') {
    const email = mailer();
    if (!email) throw new Error('Set EMAIL_TO to enable email delivery.');
    await email.send({ subject: 'Pterodactyl Auto Backups | Email test', text: 'SMTP test message. No backup was created.' });
    console.log('SMTP server accepted the test email.');
    return;
  }
  const webhook = dry ? undefined : process.env.DISCORD_WEBHOOK_URL;
  const log = reporter(webhook);
  if (mode === '--test-webhook') {
    if (!webhook) throw new Error('Set DISCORD_WEBHOOK_URL');
    await log.send('info', 'Webhook test', 'Your Discord webhook is working. No backup was created.');
    if (log.failed()) process.exitCode = 1;
    return;
  }
  const c = config();
  const email = dry ? undefined : mailer();
  if (!dry && !email) console.log('Email disabled. Set EMAIL_TO to receive backup details.');
  async function job() {
    try {
      return await run(c, log.send, dry, email);
    } catch (err) {
      await log.send('error', 'Backup run stopped', reason(err));
      return false;
    }
  }
  if (mode) {
    if (!await job() || log.failed()) process.exitCode = 1;
    return;
  }
  const timezone = process.env.TIMEZONE ?? 'Asia/Jakarta';
  const pattern = (process.env.BACKUP_CRON ?? '0 0 * * *').trim().replace(/\s+/g, ' ');
  if (pattern.split(' ').length !== 5) throw new Error('Use a five-field cron expression');
  const cron = new Cron(pattern, { timezone, protect: true, paused: true }, async () => { await job(); });
  const next = cron.nextRun();
  if (!next) throw new Error('BACKUP_CRON has no future run. Check the day and month.');
  cron.resume();
  console.log('Schedule', pattern, timezone, 'Next run', next.toISOString());
}
main().catch(err => {
  console.error(reason(err));
  process.exitCode = 1;
});
