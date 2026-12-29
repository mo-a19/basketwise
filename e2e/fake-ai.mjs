/**
 * Stands in for the Claude API in tests. The real SDK talks to it, but no AI
 * runs: each note gets a fixed reply. It proves nothing about the AI's answers.
 */
import { createServer } from 'node:http';

export async function startFakeAi(port = 0) {
  const requests = [];
  let next = { items: [] };
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
    const { status = 200, stop = 'end_turn', text, items } = next;
    res.writeHead(status, { 'content-type': 'application/json' });
    if (status !== 200) return res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'stand-in error' } }));
    res.end(
      JSON.stringify({
        id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: stop, stop_sequence: null,
        content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: text ?? JSON.stringify({ items }) }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    reply: (r) => void (next = r),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}
