/** Research mode (#33): plan → search and read in parallel → notes → gaps → a cited report. */
import { describe, it, expect, afterEach } from 'vitest';
import { chatFixture, type ChatFixture } from '../test/chat-fixture';
import { startMockWeb, type MockWeb } from '../test/mock-web';
import { DEFAULT_PERMISSIONS } from '../../shared/access';

let f: ChatFixture | undefined;
let web: MockWeb | undefined;
afterEach(async () => {
  await f?.close();
  await web?.close();
  f = undefined;
  web = undefined;
});

const PLAN = JSON.stringify({
  subQuestions: [
    { question: 'How big is the tidal power market?', queries: ['tidal power market size'] },
    { question: 'Which projects are running?', queries: ['tidal stream projects'] },
    { question: 'What does it cost?', queries: ['tidal energy cost per MWh', 'tidal LCOE'] },
  ],
});

async function setup() {
  web = await startMockWeb();
  f = await chatFixture();
  for (let i = 1; i <= 18; i++) {
    web.pages.set(`/p${i}`, { title: `Tidal report ${i}`, body: `<p>Finding ${i}: tidal stream capacity reached ${i * 10} MW in site ${i}.</p>` });
  }
  await f.admin.patch('/api/admin/settings/net.allowlist', { hosts: ['127.0.0.1'] });
  await f.admin.patch('/api/admin/settings/tasks', { generateTitles: false, generateFollowUps: false, titleModel: null });
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => `/p${a + i}`);
  const results: Record<string, string[]> = {
    'tidal power market size': range(1, 6),
    'tidal stream projects': range(7, 12),
    'tidal energy cost per MWh': range(13, 15),
    'tidal LCOE': [...range(13, 14), ...range(16, 18)],
    'tidal turbines marine life': range(1, 3),
  };
  web.results = (q) => results[q] ?? [];
  expect((await f.admin.put('/api/admin/rag', { webSearch: { engine: 'searxng', baseUrl: web.url, cx: '', resultCount: 10, fetchPages: true } })).statusCode).toBe(200);
  return { fx: f, web };
}

describe('research', () => {
  it('plans, reads many sources in parallel, fills gaps and writes a cited report', async () => {
    const { fx, web } = await setup();
    fx.mock.completions.push(
      { content: PLAN, usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 } },
      { content: '- Capacity grew [1].' },
      { content: '- Projects listed [7].' },
      { content: '- Costs fell [13].' },
      { content: JSON.stringify({ gaps: [{ question: 'What are the environmental effects?', queries: ['tidal turbines marine life'] }] }) }
    );
    fx.mock.push({ text: ['Tidal power is growing.\n\n```markdown id="research-report" title="Tidal power"\n# Tidal power\n\nCapacity grew [1].\n```'] });
    const chatId = await fx.newChat(fx.admin);
    const res = await fx.admin.post(`/api/chats/${chatId}/completions`, {
      parentId: null,
      modelIds: ['mock/gpt-test'],
      content: 'Research the state of tidal power',
      features: { research: true },
    });
    expect(res.json()).toMatchObject({ runId: expect.any(String) });
    const events = await fx.readRun(fx.admin, res.json().runId);

    // Four searches: the plan's, then the gap's
    expect(web.searches.sort()).toEqual(['tidal LCOE', 'tidal energy cost per MWh', 'tidal power market size', 'tidal stream projects', 'tidal turbines marine life'].sort());
    // Every page read once, each a numbered source
    const cites = (events.filter((e) => e.event.type === 'message.citations').at(-1)!.event as any).citations;
    expect(cites).toHaveLength(18);
    expect(new Set(cites.map((c: any) => c.source.url)).size).toBe(18);
    expect(cites.map((c: any) => c.index)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));

    // Progress, live and on the reply
    const progress = events.filter((e) => e.event.type === 'message.todo').map((e) => e.event as any);
    expect(progress[0]).toMatchObject({ kind: 'research', items: [{ content: 'Plan the research', status: 'in_progress' }] });
    const last = progress.at(-1).items.map((i: any) => i.content);
    expect(last[0]).toBe('Plan the research');
    expect(last).toContain('How big is the tidal power market? — 6 sources');
    expect(last).toContain('Check for gaps — 1 more to look into');
    expect(last.at(-1)).toBe('Write the report from 18 sources');

    // The writer gets the notes and the source list, without tools
    const writer = fx.mock.requests.filter((r) => r.stream).at(-1);
    const system = writer.messages.filter((m: any) => m.role === 'system').map((m: any) => m.content).join('\n');
    // (the notes are taken in parallel, so which canned note answers which question varies)
    for (const q of ['How big is the tidal power market?', 'Which projects are running?', 'What does it cost?']) expect(system).toMatch(new RegExp(`### ${q.replace('?', '\\?')}\\n- `));
    expect(system).toContain('- Costs fell [13].');
    expect(system).toContain('### What are the environmental effects?\nNo sources were found.');
    expect(system).toContain(`[18] Tidal report`);
    expect(system).toContain('```markdown id="research-report"');
    expect(writer.tools).toBeUndefined();
    // The notes were taken from the pages
    const noteCall = fx.mock.requests.find((r) => !r.stream && JSON.stringify(r.messages).includes('Sub-question: Which projects are running?'));
    expect(JSON.stringify(noteCall.messages)).toContain('tidal stream capacity reached');

    // After a reload: the progress and sources are on the reply
    const chat = (await fx.admin.get(`/api/chats/${chatId}`)).json().chat;
    const reply = chat.messages.find((m: any) => m.role === 'assistant');
    expect(reply.parts.find((p: any) => p.type === 'todo')).toMatchObject({ kind: 'research' });
    expect(reply.parts.filter((p: any) => p.type === 'citation')).toHaveLength(18);
    expect(reply.parts.find((p: any) => p.type === 'text').text).toContain('id="research-report"');
    expect(reply.status).toBe('completed');
    // The research's own calls count toward the reply's usage
    expect(reply.usage.prompt_tokens).toBeGreaterThanOrEqual(1000);
  });

  it('needs web search, one model, and the permission', async () => {
    f = await chatFixture();
    const fx = f;
    const chatId = await fx.newChat(fx.admin);
    const send = (c = fx.admin, body: Record<string, unknown> = {}) =>
      c.post(`/api/chats/${chatId}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'Research x', features: { research: true }, ...body });
    expect((await send()).json().error.code).toBe('web_search_off');
    await fx.admin.put('/api/admin/rag', { webSearch: { engine: 'searxng', baseUrl: 'http://127.0.0.1:9', cx: '', resultCount: 3, fetchPages: false } });
    expect((await send(fx.admin, { modelIds: ['mock/gpt-test', 'mock/gpt-other'] })).json().error.code).toBe('research_one_model');
    await fx.admin.patch('/api/admin/settings/permissions.default', { ...DEFAULT_PERMISSIONS, 'features.research': false });
    const bob = await fx.newUser('bob@example.com');
    const bobChat = await fx.newChat(bob);
    expect((await bob.post(`/api/chats/${bobChat}/completions`, { parentId: null, modelIds: ['mock/gpt-test'], content: 'x', features: { research: true } })).statusCode).toBe(403);
    // The budget is the admin's
    expect((await fx.admin.patch('/api/admin/settings/research', { maxSubQuestions: 4, maxSearches: 10, maxPages: 12, gapRounds: 0 })).statusCode).toBe(200);
    expect((await fx.admin.patch('/api/admin/settings/research', { maxSubQuestions: 40, maxSearches: 10, maxPages: 12, gapRounds: 0 })).statusCode).toBe(400);
  });
});

describe('research pipeline', () => {
  it('stops between steps when the run is stopped', async () => {
    const { research } = await import('./research');
    const controller = new AbortController();
    const searched: string[] = [];
    const steps: string[][] = [];
    const result = await research(
      'q',
      { maxSubQuestions: 3, maxSearches: 10, maxPages: 10, gapRounds: 1 },
      {
        complete: async () => JSON.stringify({ subQuestions: [{ question: 'a', queries: ['a'] }, { question: 'b', queries: ['b'] }] }),
        search: async (query) => {
          searched.push(query);
          controller.abort();
          return [{ url: `https://x/${query}`, title: query, snippet: 's' }];
        },
        read: async () => {
          throw new Error('not reached');
        },
        signal: controller.signal,
        progress: (items) => steps.push(items.map((i) => i.content)),
      }
    );
    // The stop came during the first search: nothing more was searched or read, and there was no gap round
    expect(searched).toEqual(['a']);
    expect(result.sources).toEqual([]);
    expect(steps.at(-1)!.some((s) => s.startsWith('Check for gaps'))).toBe(false);
  });
});
