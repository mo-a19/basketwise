import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error Plain JavaScript, shared with the browser test.
import { startFakeAi } from '../../../e2e/fake-ai.mjs';
import { startApi, type Api } from './helpers.ts';

const KEY = 'test-key-not-real';
let ai: Awaited<ReturnType<typeof startFakeAi>>;
let api: Api;
beforeAll(async () => {
  ai = await startFakeAi();
  api = await startApi({ ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: ai.url, AI_DAILY_LIMIT: '14' });
  await api.sync.syncAll();
});
afterAll(async () => {
  await api.stop();
  await ai.stop();
});
const ask = (text: string) => api.client().post('/assistant/list', { text });
const names = (o: { name: string }[]) => o.map((p) => p.name);

describe('AI shopping list', () => {
  it('finds products for each item, trying broader terms and leaving gaps where there is nothing', async () => {
    ai.reply({
      items: [
        { name: 'Spaghetti', packs: 1, searches: ['spaghetti', 'pasta'] },
        { name: 'Beans', packs: 3, searches: ['heinz baked beans'] },
        { name: 'Tea', packs: 1, searches: ['tea'] },
        { name: 'Saffron', packs: 1, searches: ['saffron'] },
      ],
    });
    const { status, body } = await ask('spag bol, 3 tins of heinz beans, tea and saffron');
    expect(status).toBe(200);
    const [pasta, beans, tea, saffron] = body.items;
    expect(pasta.options.length).toBeGreaterThan(1);
    expect(names(pasta.options).every((n) => /pasta/i.test(n))).toBe(true);
    expect(beans).toMatchObject({ quantity: 3 });
    expect(names(beans.options).every((n) => n.startsWith('Heinz'))).toBe(true);
    // Search alone would also return steak.
    expect(names(tea.options)).toEqual(['Yorkshire Tea Tea Bags 160 Pack']);
    expect(tea.options[0].cheapest.pence).toBeGreaterThan(0);
    expect(saffron.options).toEqual([]);

    const sent = ai.requests.at(-1)!;
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.body).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default', output_config: { effort: 'low', format: { type: 'json_schema' } } });
    expect(sent.body.messages).toEqual([{ role: 'user', content: 'spag bol, 3 tins of heinz beans, tea and saffron' }]);
  });
  it('keeps odd quantities within what a basket accepts', async () => {
    ai.reply({ items: [{ name: 'Milk', packs: 0, searches: ['milk'] }, { name: 'Eggs', packs: 5000, searches: ['eggs'] }] });
    expect((await ask('milk eggs')).body.items.map((i: { quantity: number }) => i.quantity)).toEqual([1, 99]);
  });
  it('explains when there is nothing to list', async () => {
    ai.reply({ items: [] });
    expect((await ask('write me a poem')).body.error.code).toBe('no_items');
  });
  it('turns every kind of failure into a plain message', async () => {
    const codes: string[] = [];
    for (const r of [{ stop: 'refusal', text: '' }, { stop: 'schema_enforcement_failed', text: '{"items":[]}' }, { text: '{"items":[{"na' }, { status: 401 }, { status: 400 }, { status: 529 }]) {
      ai.reply(r);
      const { status, body } = await ask('milk and eggs');
      expect(status).toBeGreaterThanOrEqual(422);
      expect(body.error.message).not.toMatch(/stand-in|key|anthropic/i);
      codes.push(body.error.code);
    }
    expect(codes.slice(1)).toEqual(['not_understood', 'ai_unavailable', 'ai_unavailable', 'ai_unavailable', 'ai_busy']);
    expect(['not_understood', 'ai_unavailable']).toContain(codes[0]);
  });
  it('checks the text before calling the AI', async () => {
    const before = ai.requests.length;
    expect((await ask(' a ')).status).toBe(400);
    expect((await ask('x'.repeat(1001))).status).toBe(400);
    expect(ai.requests.length).toBe(before);
  });
  it('stops at the daily limit, then at the limit for one visitor', async () => {
    ai.reply({ items: [{ name: 'Milk', packs: 1, searches: ['milk'] }] });
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++) codes.push((await ask('milk please')).body.error?.code);
    expect(codes).toContain('ai_limit');
    expect(codes.at(-1)).toBe('rate_limited');
    const before = ai.requests.length;
    await ask('milk please');
    expect(ai.requests.length).toBe(before);
  });
  it('says whether it is on, and is absent without a key', async () => {
    expect((await api.client().get('/catalogue')).body.aiList).toBe(true);
    const off = await startApi();
    try {
      expect((await off.client().get('/catalogue')).body.aiList).toBe(false);
      expect((await off.client().post('/assistant/list', { text: 'milk and eggs' })).status).toBe(404);
    } finally {
      await off.stop();
    }
  });
});
