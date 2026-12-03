import { DurableObject } from 'cloudflare:workers';

export const utcMonth = (now: Date) => now.toISOString().slice(0, 7);

export class CompanyUsage extends DurableObject<Env> {
  async meter(limit: number, units: number, now = new Date()) {
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(units) || units < 0)
      throw new Error('Invalid usage reservation.');
    const month = utcMonth(now);
    return this.ctx.storage.transaction(async (storage) => {
      const previous = await storage.get<{ month: string; used: number }>('usage');
      const effectiveMonth = previous && previous.month > month ? previous.month : month;
      const used = previous?.month === effectiveMonth ? previous.used : 0;
      const allowed = units === 0 || used + units <= limit;
      const next = allowed ? used + units : used;
      if (allowed && units) await storage.put('usage', { month: effectiveMonth, used: next });
      return { allowed, used: next, month: effectiveMonth, limit, remaining: Math.max(0, limit - next) };
    });
  }
}
