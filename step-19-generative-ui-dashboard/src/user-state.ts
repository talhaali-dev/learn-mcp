import { DurableObject } from 'cloudflare:workers';
import { createInput } from './orders';
import { z } from 'zod';

const minute = 60_000;
const day = 24 * 60 * minute;
const maxWrites = 20;
const draftSchema = createInput.extend({ updatedAt: z.number().int() });
export type Draft = z.infer<typeof draftSchema>;
export type DraftLine = { customerId: string; orderedAt: string; productId: string; quantity: number };
type Rate = { windowStart: number; count: number };
type Submission = { token: string; startedAt: number };
export type SalesEventName = 'order.created' | 'sales.threshold_reached';
export type SalesEvent = { eventId: string; name: SalesEventName; timestamp: string;
  data: Record<string, string>; cursor: string };

export class UserState extends DurableObject<Env> {
  async setEventSubscriptions(names: SalesEventName[]): Promise<SalesEventName[]> {
    await this.ctx.storage.put('eventSubscriptions', [...new Set(names)]);
    return names;
  }

  async receiveEvent(event: SalesEvent): Promise<boolean> {
    return this.ctx.storage.transaction(async (storage) => {
      const subscriptions = await storage.get<SalesEventName[]>('eventSubscriptions') ?? [];
      if (!subscriptions.includes(event.name)) return false;
      const recent = await storage.get<SalesEvent[]>('recentEvents') ?? [];
      if (recent.some((item) => item.eventId === event.eventId)) return false;
      await storage.put('recentEvents', [...recent, event].slice(-50));
      return true;
    });
  }

  async recentEvents(): Promise<SalesEvent[]> {
    return await this.ctx.storage.get<SalesEvent[]>('recentEvents') ?? [];
  }

  async consumeWrite(lane: 'write' | 'all' = 'write'): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    return this.ctx.storage.transaction(async (storage) => {
      const now = Date.now();
      const key = lane === 'write' ? 'rate' : 'rate:all';
      const max = lane === 'write' ? maxWrites : 120;
      const previous = await storage.get<Rate>(key);
      const rate = !previous || now >= previous.windowStart + minute
        ? { windowStart: now, count: 0 } : previous;
      if (rate.count >= max) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((rate.windowStart + minute - now) / 1000)) };
      await storage.put(key, { ...rate, count: rate.count + 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    });
  }

  async consumeConfirmation(nonce: string, expires: number): Promise<boolean> {
    return this.ctx.storage.transaction(async (storage) => {
      const now = Date.now();
      if (expires <= now) return false;
      const used = await storage.get<Record<string, number>>('usedConfirmations') ?? {};
      if (Object.hasOwn(used, nonce)) return false;
      const active = Object.fromEntries(Object.entries(used).filter(([, expiry]) => expiry > now));
      await storage.put('usedConfirmations', { ...active, [nonce]: expires });
      return true;
    });
  }

  async addToDraft(line: DraftLine): Promise<Draft> {
    return this.ctx.storage.transaction(async (storage) => {
      if (await storage.get<Submission>('submission')) throw new Error('Draft submission is in progress. Try again shortly.');
      const current = await storage.get<Draft>('draft');
      if (current && (current.customerId !== line.customerId || current.orderedAt !== line.orderedAt))
        throw new Error('Draft customer or date differs. Clear the draft before starting another order.');
      if ((current?.items.length ?? 0) >= 50) throw new Error('A draft can contain at most 50 items.');
      const draft: Draft = {
        customerId: line.customerId, orderedAt: line.orderedAt,
        items: [...(current?.items ?? []), { productId: line.productId, quantity: line.quantity }],
        updatedAt: Math.max(Date.now(), (current?.updatedAt ?? 0) + 1),
      };
      draftSchema.parse(draft);
      await storage.put('draft', draft);
      await storage.setAlarm(draft.updatedAt + day);
      return draft;
    });
  }

  async viewDraft(): Promise<Draft | null> {
    return (await this.ctx.storage.get<Draft>('draft')) ?? null;
  }

  async clearDraft(expectedUpdate?: number): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const draft = await storage.get<Draft>('draft');
      if (expectedUpdate !== undefined && draft?.updatedAt !== expectedUpdate)
        throw new Error('The draft changed. Review it before confirming again.');
      const submission = await storage.get<Submission>('submission');
      if (submission && Date.now() < submission.startedAt + 30_000)
        throw new Error('Draft submission is in progress. Try again shortly.');
      await storage.delete('submission');
      await storage.delete('draft');
      await storage.deleteAlarm();
    });
  }

  async beginSubmission(expectedUpdate?: number): Promise<{ token: string; draft: Draft }> {
    return this.ctx.storage.transaction(async (storage) => {
      const draft = await storage.get<Draft>('draft');
      if (!draft) throw new Error('There is no draft to submit.');
      if (expectedUpdate !== undefined && draft.updatedAt !== expectedUpdate)
        throw new Error('The draft changed. Review it before confirming again.');
      const existing = await storage.get<Submission>('submission');
      if (existing) {
        if (Date.now() < existing.startedAt + 30_000) throw new Error('Draft submission is in progress. Try again shortly.');
        await storage.put('submission', { ...existing, startedAt: Date.now() });
        return { token: existing.token, draft };
      }
      const token = crypto.randomUUID();
      await storage.put('submission', { token, startedAt: Date.now() } satisfies Submission);
      return { token, draft };
    });
  }

  async finishSubmission(token: string, saved: boolean): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const submission = await storage.get<Submission>('submission');
      if (!submission || submission.token !== token) throw new Error('Draft submission changed. Check orders before retrying.');
      if (saved) {
        await storage.delete('draft');
        await storage.deleteAlarm();
      }
      await storage.delete('submission');
    });
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.transaction(async (storage) => {
      const draft = await storage.get<Draft>('draft');
      const submission = await storage.get<Submission>('submission');
      if (!draft) return;
      if (submission) {
        await storage.setAlarm(Date.now() + minute);
      } else if (Date.now() >= draft.updatedAt + day) {
        await storage.delete('draft');
      } else {
        await storage.setAlarm(draft.updatedAt + day);
      }
    });
  }
}
