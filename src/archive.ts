import { createHash } from 'node:crypto';
import type { Backup, Store } from './panel.js';

export async function downloadArchive(store: Store, backup: Backup, limitMiB: number, local: boolean) {
  const size = backup.bytes;
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Invalid backup size.');
  if (size > limitMiB * 1048576)
    throw new Error(`Archive exceeds the configured ${limitMiB} MiB upload limit. Download it from the panel.`);

  const url = URL.parse(await store.downloadUrl(backup.uuid));
  if (!url || url.username || url.password || (url.protocol !== 'https:' &&
      !(local && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))))
    throw new Error('Invalid download URL. Check the node HTTPS configuration.');

  // Signed storage requests must never carry the panel's API key.
  const bytes = new Uint8Array(size);
  let offset = 0;
  try {
    const response = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(120000), headers: { 'Accept-Encoding': 'identity' }
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error();
    }
    for await (const chunk of response.body) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  } catch {
    throw new Error('Archive download failed. Check node access and backup size.');
  }
  if (offset !== size || bytes[0] !== 0x1f || bytes[1] !== 0x8b)
    throw new Error('Incomplete or invalid gzip archive.');
  if (backup.checksum) {
    const match = /^(sha1|sha256|sha512|md5):([a-f0-9]+)$/i.exec(backup.checksum);
    if (!match || createHash(match[1]).update(bytes).digest('hex') !== match[2].toLowerCase())
      throw new Error('Could not verify the backup checksum.');
  }
  return new Blob([bytes], { type: 'application/gzip' });
}
