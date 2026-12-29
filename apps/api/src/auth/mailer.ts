import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';
import { ENV, type Env } from '../env.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Sends through SMTP when configured. Otherwise saves each email to a local folder. */
@Injectable()
export class Mailer {
  private readonly log = new Logger('Mailer');
  private readonly smtp: Transporter | null;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.smtp = env.SMTP_URL ? nodemailer.createTransport(env.SMTP_URL) : null;
  }

  async send(mail: Mail): Promise<void> {
    if (this.smtp) {
      await this.smtp.sendMail({ from: this.env.MAIL_FROM, ...mail });
      return;
    }
    const dir = resolve(this.env.MAIL_OUTBOX_DIR);
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
    await writeFile(file, JSON.stringify(mail, null, 2));
    this.log.log(`Email "${mail.subject}" saved to ${file}`);
  }
}
