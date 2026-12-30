import nodemailer from 'nodemailer';
import { numberOption } from './config.js';

type Letter = {
  subject: string;
  text: string;
  html?: string;
  attachment?: { filename: string; content: Buffer };
};

export type Mailer = {
  limitMiB: number;
  send: (letter: Letter) => Promise<void>;
};

export function mailer(): Mailer | undefined {
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, EMAIL_FROM: from, EMAIL_TO: to } = process.env;
  if (!to?.trim()) return;
  const address = /^[^\s,;<>@]+@[^\s,;<>@]+$/;
  if (!host?.trim() || !from || !address.test(from) || !address.test(to))
    throw new Error('Set SMTP_HOST and one valid address each for EMAIL_FROM and EMAIL_TO.');
  if (Boolean(user) !== Boolean(pass)) throw new Error('Set both SMTP_USER and SMTP_PASS or leave both blank.');
  const port = numberOption('SMTP_PORT', 587, 1, 65535);
  const local = ['localhost', '127.0.0.1', '::1'].includes(host);
  const transport = nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: !local || !!user,
    auth: user && pass ? { user, pass } : undefined,
    disableFileAccess: true, disableUrlAccess: true,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 120000
  });
  return {
    limitMiB: numberOption('EMAIL_MAX_MIB', 15, 0, 100),
    async send({ subject, text, html, attachment }) {
      try {
        const result = await transport.sendMail({
          from, to, subject, text, html,
          attachments: attachment ? [{ ...attachment, contentType: 'application/gzip' }] : []
        });
        if (!result.accepted.length) throw new Error();
      } catch {
        throw new Error('SMTP delivery failed. Check credentials, recipient and provider size limits.');
      }
    }
  };
}
