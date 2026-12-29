import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FeedAdapter, mapFeedRow, safeStoreUrl } from '../src/adapters/feed.adapter.ts';
import type { AdapterItem } from '../src/adapters/types.ts';

const beans = { id: 'b1', name: 'Heinz Beanz 415g', brand: 'Heinz', gtin: '5000157024671', price_pence: 140, category: 'food-cupboard' };

describe('feed adapter', () => {
  let server: Server;
  let url: string;
  let responses: { status: number; body: string }[] = [];
  let auth: string | undefined;
  beforeAll(async () => {
    server = createServer((req, res) => {
      auth = req.headers.authorization;
      const r = responses.shift() ?? { status: 500, body: '' };
      res.writeHead(r.status).end(r.body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed`;
  });
  afterAll(() => void server.close());
  const read = async () => {
    const out: AdapterItem[] = [];
    for await (const i of new FeedAdapter('tesco', url, 'secret').fetchListings()) out.push(i);
    return out;
  };

  it('retries a busy server, sends the token, and reports unreadable lines', async () => {
    const line = JSON.stringify({ ...beans, checked_at: new Date().toISOString() });
    responses = [{ status: 503, body: '' }, { status: 200, body: `${line}\nnot json\n\n` }];
    expect((await read()).map((i) => i.ok)).toEqual([true, false]);
    expect(auth).toBe('Bearer secret');
  });
  it('gives up at once when access is refused', async () => {
    responses = [{ status: 401, body: '' }, { status: 200, body: '{}' }];
    await expect(read()).rejects.toThrow('HTTP 401');
    expect(responses).toHaveLength(1);
  });
  it('only keeps links to the supermarket itself', () => {
    expect(safeStoreUrl('tesco', 'https://www.tesco.com/groceries/en-GB/products/1')).toContain('tesco.com');
    for (const bad of ['http://www.tesco.com/x', 'https://tesco.com.evil.example/x', 'https://eviltesco.com', 'javascript:alert(1)', 'nonsense']) {
      expect(safeStoreUrl('tesco', bad)).toBeNull();
    }
  });
  it('rejects prices from the future', () => {
    expect(mapFeedRow('tesco', { ...beans, checked_at: '2999-01-01' }).ok).toBe(false);
  });
});
