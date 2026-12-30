import { setTimeout as sleep } from 'node:timers/promises';
import type { Config } from './config.js';

export interface Server {
  identifier: string;
  server_owner?: boolean;
  name: string;
  status?: string;
  is_suspended?: boolean;
  is_installing?: boolean;
  is_transferring?: boolean;
  feature_limits: { backups: number };
}

export interface Backup {
  uuid: string;
  name: string;
  is_locked: boolean;
  is_successful: boolean;
  completed_at: string | null;
  created_at: string;
  bytes: number;
  checksum?: string | null;
}

export function panel(c: Config) {
  async function request(path: string, method = 'GET', name?: string, deadline?: AbortSignal) {
    for (let i = 0; ; i++) {
      deadline?.throwIfAborted();
      const timeout = AbortSignal.timeout(30000);
      let res: Response;
      try {
        res = await fetch(c.base + '/api/client' + path, {
          method, redirect: 'error', signal: deadline ? AbortSignal.any([deadline, timeout]) : timeout,
          headers: { Authorization: 'Bearer ' + c.key, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: name ? JSON.stringify({ name }) : undefined
        });
      } catch {
        if (method !== 'GET' || i >= 2) throw new Error('Panel connection failed during ' + method);
        await sleep(2000 * (i + 1), undefined, { signal: deadline });
        continue;
      }
      if (res.ok) {
        if (method === 'DELETE') return;
        try { return await res.json(); }
        catch { throw new Error('Invalid JSON response from the panel'); }
      }
      await res.body?.cancel();
      const delay = Number(res.headers.get('retry-after')) || 2 ** (i+1);
      if (i < 2 && delay > 0 && delay <= 60 &&
          (res.status === 429 || (method === 'GET' && res.status >= 500))) {
        await sleep(delay * 1000, undefined, { signal: deadline });
        continue;
      }
      throw new Error(`Panel HTTP ${res.status} during ${method}`);
    }
  }

  async function list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    for (let page = 1; ; page++) {
      const result = await request(path + (path.includes('?') ? '&' : '?') + 'per_page=50&page=' + page);
      const pagination = result?.meta?.pagination;
      if (!Array.isArray(result?.data) || pagination?.current_page !== page || !Number.isInteger(pagination.total_pages))
        throw new Error('Invalid pagination data from the panel');
      for (const row of result.data) items.push(row.attributes);
      if (page >= pagination.total_pages) return items;
    }
  }

  function backups(id: string) {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid server identifier');
    const path = '/servers/' + id + '/backups';
    return {
      list: () => list<Backup>(path),
      create: async (name: string): Promise<Backup> => (await request(path, 'POST', name)).attributes,
      get: async (uuid: string, deadline?: AbortSignal): Promise<Backup> =>
        (await request(path + '/' + encodeURIComponent(uuid), 'GET', undefined, deadline)).attributes,
      downloadUrl: async (uuid: string): Promise<string> =>
        (await request(path + '/' + encodeURIComponent(uuid) + '/download'))?.attributes?.url,
      remove: (uuid: string) => request(path + '/' + encodeURIComponent(uuid), 'DELETE')
    };
  }
  return {
    username: async (): Promise<string | undefined> => (await request('/account'))?.attributes?.username,
    servers: () => list<Server>(c.scope === 'admin-all' ? '?type=admin-all' : ''),
    backups
  };
}
export type Store = ReturnType<ReturnType<typeof panel>['backups']>;
