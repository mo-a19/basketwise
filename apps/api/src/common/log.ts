import { Inject, Injectable, Logger } from '@nestjs/common';
import { DB, type Db } from '../db/client.ts';
import { integrationLogs } from '../db/schema.ts';

/** Writes to the console and to the log table shown in the admin dashboard. */
@Injectable()
export class SystemLog {
  private readonly console = new Logger('System');
  constructor(@Inject(DB) private readonly db: Db) {}

  async write(level: 'info' | 'warn' | 'error', area: string, message: string, runId?: string): Promise<void> {
    this.console[level === 'info' ? 'log' : level](`[${area}] ${message}`);
    await this.db.insert(integrationLogs).values({ level, area, message: message.slice(0, 2000), runId });
  }
}
