import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { run, expired, archiveName, fileSize, duration } from '../dist/run.js';
import { reporter } from '../dist/discord.js';
import { downloadArchive } from '../dist/archive.js';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const options = {
  base: 'https://example.org', key: 'test', scope: 'admin-all',
  include: new Set(), exclude: new Set(), poll: 1, timeout: 1000,
  retries: 1, delay: 1, keep: 1
};
const server = { identifier: 'abc12345', name: 'Alpha', feature_limits: { backups: 2 } };
const old = {
  uuid: '12345678-1234-1234-1234-1234567890ab', is_locked: false,
  is_successful: true, completed_at: '2025-01-01', name: 'PAB-2025-01-01T00:00:00.000Z'
};
const page = (items, current_page=1, total_pages=1) => Response.json({
  data: items.map(attributes => ({ attributes })), meta: { pagination: { current_page, total_pages } }
});

async function simulate(t, respond, dry=false, email) {
  const calls = [], events = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/api/client/account') return Response.json({attributes:{username:'test_user'}});
    calls.push(init.method + ' ' + path);
    if (path === '/api/client') return page([server]);
    return respond(init.method, path);
  });
  const ok = await run(options, async (...args) => {events.push(args)}, dry, email);
  return { calls, events, ok };
}

test('polls, retries confirmed failure and rotates after success', async t => {
  let attempts = 0;
  const result = await simulate(t, (method, path) => {
    if (method === 'DELETE') return new Response(null, {status:204});
    if (method === 'POST') {
      attempts++;
      return Response.json({attributes: {uuid:'new', completed_at:null, is_successful:false}});
    }
    if (path.endsWith('/new')) return Response.json({attributes:{...old, uuid:'new', bytes:1024, is_successful:attempts===2}});
    return page(attempts === 2 ? [old, {...old, uuid:'new'}] : [old]);
  });
  assert.ok(result.ok);
  assert.deepEqual(result.calls.map(c => c.split(' ')[0]), ['GET','GET','POST','GET','GET','POST','GET','GET','DELETE']);
  assert.equal(result.events[2][1], 'Backup completed');
  assert.match(result.events[2][2], /Server name.*Alpha.*\n.*Server ID.*abc12345/);
  assert.match(result.events[2][2], /📦.*1 KiB.*⏱️/u);
  assert.match(result.events.at(-1)[2], /📦.*1 KiB.*⏱️/u);
  assert.doesNotMatch(JSON.stringify(result.events), /test_user|PAB-|https:|Email sent/);
});

test('dry run never writes', async t => {
  const result = await simulate(t, () => page([old]), true);
  assert.ok(result.ok);
  assert.ok(result.calls.every(c => c.startsWith('GET')));
});

for (const [name, rows] of [['quota', [old, old]], ['pending', [{...old, completed_at:null}]]]) {
  test(name + ' blocks creation and deletion', async t => {
    const result = await simulate(t, () => page(rows));
    assert.equal(result.ok, false);
    assert.equal(result.calls.length, 2);
  });
}

test('unknown POST outcome is never retried', async t => {
  const result = await simulate(t, method => {
    if (method === 'POST') throw new Error('Network');
    return page([old]);
  });
  assert.equal(result.ok, false);
  assert.equal(result.calls.length, 3);
});

test('retention excludes locked, manual and failed backups', () => {
  const rows = [old, {...old, is_locked:true}, {...old, name:'manual'}, {...old,is_successful:false}];
  assert.deepEqual(expired(rows, 1, 'new'), [old]);
  assert.deepEqual(expired(rows, 0, 'new'), []);
  assert.deepEqual(expired(rows, 2, 'new'), []);
});

test('paginates admin-all and filters servers', async t => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const {pathname, searchParams} = new URL(url);
    seen.push(pathname);
    if (pathname !== '/api/client') return page([]);
    assert.equal(searchParams.get('type'),'admin-all');
    const p = Number(searchParams.get('page'));
    return page([{...server, identifier:'id'+p}], p, 2);
  });
  assert.ok(await run({...options, exclude:new Set(['id1'])}, async () => {}, true));
  assert.deepEqual(seen, ['/api/client','/api/client','/api/client/servers/id2/backups']);
});

test('Discord webhook payload and rate limit handling', async t => {
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent.push([url, JSON.parse(init.body)]);
    if (sent.length === 1) return Response.json({retry_after:0.001}, {status:429});
    return Response.json({});
  });
  const log = reporter('https://discord.com/api/webhooks/123/test');
  await log.send('success', 'OK', 'detail');
  assert.equal(log.failed(), false);
  assert.equal(sent.length, 2);
  const [url, body] = sent[1];
  assert.equal(url.searchParams.get('with_components'), 'true');
  assert.equal(body.flags, 32768);
  assert.equal(body.components[0].type, 17);
  assert.deepEqual(body.allowed_mentions.parse, []);
  assert.ok(!body.embeds && !body.content);
});

test('webhook errors are reported without throwing', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null,{status:404}));
  const log = reporter('https://discord.com/api/webhooks/123/test');
  await log.send('info','Test','detail');
  assert.ok(log.failed());
});

test('Discord honors Retry-After when the response is plain text', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => ++calls === 1
    ? new Response('Busy', {status:429, headers:{'Retry-After':'0.001'}})
    : Response.json({}));
  const log = reporter('https://discord.com/api/webhooks/123/test');
  await log.send('info','Test','detail');
  assert.equal(calls, 2);
  assert.equal(log.failed(), false);
});

for (const flag of ['is_installing', 'is_transferring']) {
  test('skips unavailable servers with ' + flag, async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => page([{...server, [flag]:true}]));
    const messages = [];
    assert.ok(await run(options, async (_, title) => messages.push(title)));
    assert.equal(fetch.mock.callCount(), 1);
    assert.ok(messages.includes('Server skipped'));
  });
}

for (const missing of [false, true]) {
  test(missing ? 'missing replacement stops cleanup' : 'newly locked backup survives cleanup', async t => {
    let created = false;
    const fresh = {...old, uuid:'new', bytes:1024};
    const result = await simulate(t, method => {
      if (method === 'POST') {
        created = true;
        return Response.json({attributes:fresh});
      }
      return page(created && !missing ? [{...old,is_locked:true}, fresh] : [old]);
    });
    assert.equal(result.ok, !missing);
    assert.equal(result.calls.length, 4);
    assert.ok(!result.calls.some(c => c.startsWith('DELETE')));
  });
}

test('poll timeout cancels rate-limit backoff without another POST', async t => {
  const result = await simulate(t, (method,path) => {
    if (method === 'POST') return Response.json({attributes:{uuid:'new',completed_at:null}});
    if (path.endsWith('/new')) return new Response(null,{status:429, headers:{'Retry-After':'1'}});
    return page([]);
  }, false, {timeout:100});
  assert.equal(result.ok, false);
  assert.equal(result.events[1][1], 'Backup error');
  assert.equal(result.calls.length, 4);
});

for (const [key,value] of [['INCLUDE_SERVERS',',,'], ['KEEP_BACKUPS','1e1'], ['BACKUP_CRON','0 0 31 2 *']]) {
  test('rejects invalid ' + key + ' before starting', () => {
    const result = spawnSync(process.execPath, ['dist/index.js'], {
      env: {...process.env, PANEL_URL:options.base, PANEL_API_KEY:'test', DISCORD_WEBHOOK_URL:'',
        SERVER_SCOPE:'user', INCLUDE_SERVERS:'', EXCLUDE_SERVERS:'', KEEP_BACKUPS:'0',
        TIMEZONE:'UTC', EMAIL_TO:'', [key]:value},
      timeout:3000, encoding:'utf8'
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(key));
  });
}

test('download verifies bytes and uses the storage URL without panel credentials', async t => {
  const data = gzipSync('archive fixture');
  const checksum = 'sha256:' + createHash('sha256').update(data).digest('hex');
  const filename = 'test.tar.gz';
  const store = {downloadUrl: async () => 'https://storage.example.org/file?token=private'};

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(new Headers(init.headers).has('authorization'), false);
    return new Response(data);
  });
  const backup = {...old, bytes:data.length, checksum};
  const file = await downloadArchive(store, backup, 10, false);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),data);
  await assert.rejects(downloadArchive(store,{...backup,checksum:'sha256:00'},10,false),/checksum/);
});

test('formats file sizes, elapsed time and portable archive names', () => {
  assert.equal(duration(3723000),'1h 2m 3s');
  assert.equal(duration(0),'0s');
  assert.equal(fileSize(1024),'1 KiB');
  assert.equal(fileSize(1.5 * 1024 ** 3),'1.5 GiB');
  assert.equal(archiveName('../Survival Server','abc12345',old),'Survival-Server_abc12345_2025-01-01-000000Z.tar.gz');
});

test('oversized backup skips download and cleanup', async t => {
  let report;
  const result = await simulate(t, (method,path) => {
    if (method === 'POST') return Response.json({attributes:{...old,uuid:'new',bytes:12000000}});
    if (path.endsWith('/download')) return Response.json({attributes:{url:'https://storage.example.org/file?key=abc&expires=1'}});
    return page([old]);
  }, false, {limitMiB:10,send:async mail=>{report=mail}});
  assert.ok(!result.ok);
  assert.equal(result.calls.length,4);
  assert.match(report.html,/href="https:\/\/storage.example.org\/file\?key=abc&amp;expires=1"/);
  assert.match(report.text,/exceeds/);
  assert.match(report.html,/No attachment[\s\S]*exceeds/);
  assert.equal(report.attachment,undefined);
  assert.ok(result.events.some(e => e[2].includes('without the attachment')));
});

test('SMTP receives the backup report and archive while Discord only receives status', async t => {
  const {createServer} = await import('node:net');
  const {once} = await import('node:events');
  const {mailer} = await import('../dist/email.js');
  let message = '';
  const smtp = createServer(socket => {
    let buffer = '', receiving = false;
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk.toString();
      while (buffer.includes('\r\n')) {
        const i = buffer.indexOf('\r\n');
        const line = buffer.slice(0,i);
        buffer = buffer.slice(i+2);
        if (receiving && line !== '.') {
          message += line + '\r\n';
          continue;
        }
        if (line === 'DATA') {
          receiving = true;
          socket.write('354 Send message\r\n');
        } else {
          receiving = false;
          socket.write('250 OK\r\n');
        }
      }
    });
  });
  smtp.listen(0,'127.0.0.1');
  await once(smtp,'listening');
  t.after(() => smtp.close());
  const original = process.env;
  process.env = {...original, SMTP_HOST:'127.0.0.1', SMTP_PORT:String(smtp.address().port),
    SMTP_USER:'', SMTP_PASS:'', EMAIL_FROM:'sender@example.org', EMAIL_TO:'admin@example.org', EMAIL_MAX_MIB:'15'};
  t.after(() => {process.env=original});
  const data = gzipSync('email attachment');
  let requests = 0;
  const fresh = {...old, uuid:'new', bytes:data.length, checksum:'sha256:'+createHash('sha256').update(data).digest('hex')};
  const result = await simulate(t, (method,path) => {
    if (method === 'POST') return Response.json({attributes:fresh});
    if (path.endsWith('/download')) return Response.json({attributes:{url:'https://storage.example.org/archive?token=' + (++requests === 1 ? 'private' : 'recipient')}});
    if (path === '/archive') return new Response(data);
    return page([]);
  },false,mailer());
  assert.equal(result.ok,true);
  assert.match(message,/To: admin@example.org/i);
  assert.match(message,/Content-Type: multipart\/alternative/i);
  assert.match(message,/Content-Type: text\/html/i);
  assert.match(message,/Content-Type: text\/plain/i);
  assert.match(message,/User: test_user/);
  assert.match(message,/Server ID: abc12345/);
  assert.match(message,/Content-Disposition: attachment;[\s\S]*?\.tar\.gz/i);
  assert.ok(message.includes(data.toString('base64')));
  assert.ok(!message.includes('token=private'));
  assert.equal(requests,2);
  const decoded = message.replace(/=\r\n/g,'').replace(/=3D/g,'=');
  assert.match(decoded,/href="https:\/\/storage.example.org\/archive\?token=recipient"/);
  assert.match(decoded,/>Download &nbsp;/);
  assert.doesNotMatch(JSON.stringify(result.events),/admin@example|test_user|PAB-|\.tar\.gz|sha256|https:|token=/);
});

test('details-only email never requests the archive', async t => {
  let report;
  const result = await simulate(t, method => method === 'POST'
    ? Response.json({attributes:{...old,uuid:'new',bytes:2000}}) : page([]),
    false,{limitMiB:0,send:async letter=>{report=letter}});
  assert.ok(result.ok);
  assert.equal(result.calls.length,3);
  assert.equal(report.attachment,undefined);
  assert.match(report.text,/Details only/);
  assert.match(report.html,/Details only/);
  assert.doesNotMatch(report.html,/Attached archive/);
  assert.doesNotMatch(report.html,/>Download /);
});

test('a missing second link preserves the verified email attachment', async t => {
  let report, issued = false;
  const data = gzipSync('test');
  const result = await simulate(t, (method,path) => {
    if (method === 'POST') return Response.json({attributes:{...old,uuid:'new',bytes:data.length}});
    if (path.endsWith('/download')) {
      if (issued) return new Response(null,{status:403});
      issued = true;
      return Response.json({attributes:{url:'https://storage.example.org/archive'}});
    }
    if (path === '/archive') return new Response(data);
    return page([]);
  },false,{limitMiB:10,send:async mail=>{report=mail}});
  assert.ok(result.ok);
  assert.deepEqual(report.attachment.content,data);
  assert.doesNotMatch(report.html, /<a\s/i);
  assert.doesNotMatch(report.text, /https?:/);
  assert.doesNotMatch(report.html,/storage.example.org/);
});

test('HTML report escapes server data and only links to the download', async () => {
  const {backupReport} = await import('../dist/email-template.js');
  const report = backupReport({
    server:'A&B <img src=x>\r\nTest', id:'abc12345', user:'<script>alert(1)</script>',
    backup:old.name, uuid:old.uuid, completed:old.completed_at, size:'2 MiB', duration:'1s',
    checksum:'sha256:123', filename:'test.tar.gz', downloadUrl:'https://storage.example.org/archive'
  });
  assert.doesNotMatch(report.subject,/[\r\n]/);
  assert.doesNotMatch(report.html,/<img|<script/);
  assert.match(report.html,/A&amp;B &lt;img/);
  assert.deepEqual(report.html.match(/href="[^"]*"/g), ['href="https://storage.example.org/archive"']);
  assert.doesNotMatch(report.html + report.text, /View backups/i);
  assert.match(report.html,/Attached archive[\s\S]*test.tar.gz/);
});

test('SMTP failure preserves old backups and does not expose SMTP errors to Discord', async t => {
  const result = await simulate(t, method => method === 'POST'
    ? Response.json({attributes:{...old,uuid:'new',bytes:2000}}) : page([old]),
    false,{limitMiB:0,send:async ()=>{throw new Error('secret')}});
  assert.equal(result.ok,false);
  assert.equal(result.calls.length,3);
  assert.equal(result.events[1][1],'Email delivery failed');
  assert.match(result.events[1][2], /📦.*KiB.*⏱️/u);
  assert.doesNotMatch(JSON.stringify(result.events),/secret/);
});
