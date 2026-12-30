type Report = {
  server: string;
  id: string;
  user: string;
  backup: string;
  uuid: string;
  completed: string;
  size: string;
  duration: string;
  checksum: string;
  filename?: string;
  issue?: string;
  downloadUrl?: string;
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const wrap = 'overflow-wrap:anywhere;word-break:break-word';
const label = 'color:#acadb1;font:12px/18px Arial,sans-serif';
const table = 'role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="table-layout:fixed"';
const mono = "font:13px/1.55 Consolas,'Courier New',monospace;word-break:break-all";

function row(key: string, value: string) {
  return `<tr>
    <th class="key" scope="row" valign="top" align="left" width="24%" style="padding:10px 0;border-top:1px solid #343538;color:#a9aaaf;font-weight:400">${key}</th>
    <td class="value" style="padding:10px 0;border-top:1px solid #343538;color:#e6e6e7;${wrap}">${escapeHtml(value)}</td>
  </tr>`;
}

function metric(key: string, value: string) {
  return `<td valign="top" style="padding:0 8px 0 0;${wrap}">
    <div style="${label}">${key}</div>
    <div style="margin-top:3px;color:#fff;font:bold 22px/1.3 Arial,sans-serif">${escapeHtml(value)}</div>
  </td>`;
}

export function backupReport(r: Report) {
  let completed = r.completed;
  if (Number.isFinite(Date.parse(r.completed))) {
    try {
      completed = new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium', timeStyle: 'long', timeZone: process.env.TIMEZONE || 'Asia/Jakarta'
      }).format(new Date(r.completed));
    } catch {
      // Preserve the panel timestamp if the configured time zone is invalid.
    }
  }
  const fields = [
    ['Server name', r.server], ['Server ID', r.id], ['User', r.user],
    ['Backup', r.backup], ['Backup ID', r.uuid]
  ];
  const attachment = r.filename || r.issue || 'Details only. The archive is available in the panel.';
  const download = r.downloadUrl && /^https:\/\//i.test(r.downloadUrl) ? r.downloadUrl : undefined;
  const note = r.filename
    ? 'If the link expires, save the attached .tar.gz file.'
    : 'If the link expires, download the archive from the panel.';
  const text = [
    'Backup completed', '', ...fields.map(([key, value]) => key + ': ' + value),
    'Completed: ' + completed, 'Size: ' + r.size, 'Duration: ' + r.duration,
    'Checksum: ' + r.checksum, '', (r.filename ? 'Attachment: ' : 'No attachment. ') + attachment,
    ...(download ? ['Download (temporary link): ' + download, note] : [])
  ].join('\n');
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Backup completed</title>
<style>
@media only screen and (max-width:520px) {
  .outer{padding:16px 8px!important}
  .inset{padding-left:18px!important;padding-right:18px!important}
  .brand{font-size:14px!important}
  .stripes{width:36px!important}
  h1{font-size:28px!important}
  .key,.value{display:block!important;width:100%!important}
  .key{padding:10px 0 0!important;font-size:12px}
  .value{padding:2px 0 10px!important;border:0!important}
  .button{display:block!important}
}
</style>
</head>
<body style="margin:0;background:#101113;color:#f6f6f4;font:14px/1.5 Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${escapeHtml(r.server)} backed up in ${escapeHtml(r.duration)}. ${r.filename ? 'Archive attached.' : 'Backup report available.'}</div>
<table ${table} bgcolor="#101113"><tr><td class="outer" align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#1a1b1e" style="max-width:600px;table-layout:fixed;text-align:left;border:1px solid #35363a;border-radius:12px;color:#f6f6f4;font:14px/1.5 Arial,sans-serif">
<tr><td class="inset" style="padding:20px 32px;border-bottom:1px solid #35363a">
  <table ${table}><tr>
    <td width="40" valign="middle">
      <table role="presentation" width="27" cellpadding="0" cellspacing="0" aria-hidden="true">
        <tr><td height="7" bgcolor="#ffad62" style="border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td height="3" style="font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td height="7" bgcolor="#ff893a" style="border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td height="3" style="font-size:0;line-height:0">&nbsp;</td></tr>
        <tr><td height="7" bgcolor="#ea5d21" style="border-radius:2px;font-size:0;line-height:0">&nbsp;</td></tr>
      </table>
    </td>
    <td class="brand" style="font:bold 16px Arial,sans-serif;color:#faf9f7">Pterodactyl <span style="color:#bcbcbe;font-weight:400">Auto Backups</span></td>
    <td class="stripes" width="76" valign="middle"><div style="height:16px;background-image:repeating-linear-gradient(115deg,transparent 0,transparent 4px,#56575d 4px,#56575d 6px)"></div></td>
  </tr></table>
</td></tr>
<tr><td class="inset" style="padding:28px 32px 22px;${wrap}">
  <div style="color:#7fdfb6;font:bold 11px/18px Arial,sans-serif;letter-spacing:1.4px">&#9679;&nbsp; BACKUP COMPLETED</div>
  <h1 style="margin:8px 0 4px;font:bold 34px/1.15 Arial,sans-serif;letter-spacing:-1px;color:#faf9f7">${escapeHtml(r.server)}</h1>
  <div style="color:#b9b9be;font-size:13px">${escapeHtml(completed)}</div>
  <table ${table}><tr><td height="24" style="font-size:0;line-height:0">&nbsp;</td></tr></table>
  <table ${table}><tr>${metric('Archive size',r.size)}${metric('Duration',r.duration)}</tr></table>
</td></tr>
<tr><td class="inset" style="padding:0 32px">
  <table ${table} bgcolor="#252629"><tr><td style="padding:18px;border:1px solid #414246;border-radius:8px;${wrap}">
    <div style="font:bold 13px/1.5 Arial,sans-serif;color:${r.issue ? '#ffac66':'#f4f4f5'}">${r.filename ? 'Attached archive' : 'No attachment'}</div>
    <div style="margin-top:5px;color:#c5c6cb;${r.filename ? mono : wrap}">${escapeHtml(attachment)}</div>
    ${download ? `<div style="margin:16px 0 10px">
      <a class="button" href="${escapeHtml(download)}" style="display:inline-block;text-align:center;background:#ff923e;color:#1b1108;font:bold 15px/20px Arial,sans-serif;padding:12px 26px;border-radius:6px;text-decoration:none">Download &nbsp;&#8595;</a>
    </div>
    <div style="${label}">${note}</div>` : ''}
  </td></tr></table>
</td></tr>
<tr><td class="inset" style="padding:24px 32px 26px">
  <h2 style="margin:0 0 12px;font:bold 16px/1.4 Arial,sans-serif;color:#f5f5f6">Backup details</h2>
  <table width="100%" cellspacing="0" cellpadding="0" style="table-layout:fixed;font:14px/1.5 Arial,sans-serif">
    ${fields.slice(1).map(([key, value]) => row(key, value)).join('')}
  </table>
  <div style="border-top:1px solid #343538;padding:12px 0 5px;color:#a9aaaf">Checksum</div>
  <div style="color:#c5c6cb;${mono}">${escapeHtml(r.checksum)}</div>
</td></tr>
<tr><td class="inset" style="padding:16px 32px;border-top:1px solid #35363a;${label}">
  <strong style="color:#f0f0f1">Keep this email private.</strong> Backups may contain credentials.
</td></tr>
</table></td></tr></table>
</body></html>`;
  return { subject: `[Backup] ${r.server.replace(/[\r\n]/g, ' ')} • ${r.id}`, text, html };
}
