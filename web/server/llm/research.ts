/**
 * Research mode: plan sub-questions, search and read for each of them in
 * parallel (within a budget of searches and pages), take notes with the
 * sources' numbers, check for gaps and search again where evidence is
 * missing. The caller writes the report from the notes, citing [n].
 */
import type { TodoItem } from '../../../src/types/turn.types';
import type { CitationSource } from '../../../src/types/turn.types';
import type { SearchResult } from '../rag/websearch';
import type { TurnSource } from '../rag/sources';
import { parseJson } from '../modules/memories/learn';

export interface ResearchBudget {
  /** Sub-questions in the plan. */
  maxSubQuestions: number;
  /** Web searches in all. */
  maxSearches: number;
  /** Pages read in all. */
  maxPages: number;
  /** Rounds of searching again for what's missing. */
  gapRounds: number;
}

export const DEFAULT_RESEARCH_BUDGET: ResearchBudget = { maxSubQuestions: 5, maxSearches: 20, maxPages: 30, gapRounds: 1 };

export interface ResearchDeps {
  /** A non-streamed completion with the research model. */
  complete(system: string, user: string, maxTokens: number): Promise<string>;
  search(query: string): Promise<SearchResult[]>;
  /** A page's text, cut to what's relevant to the query. */
  read(url: string, query: string, maxTokens: number): Promise<{ url: string; title: string; text: string }>;
  /** Knowledge-base passages for a query (optional sources). */
  knowledge?(query: string): Promise<Array<{ source: CitationSource; text: string }>>;
  signal: AbortSignal;
  progress(items: TodoItem[]): void;
  /** The first source number (after the turn's other sources). */
  firstIndex?: number;
}

export interface ResearchResult {
  sources: TurnSource[];
  /** Evidence per sub-question, citing the sources' numbers. */
  notes: string;
  subQuestions: string[];
  searches: number;
}

interface SubQuestion {
  question: string;
  queries: string[];
}

/** Pages read per sub-question, at most. */
const PAGES_PER_QUESTION = 6;
/** Tokens of one page kept for the notes. */
const PAGE_TOKENS = 1500;
const CONCURRENCY = 3;

class Stopped extends Error {}

function subQuestions(raw: string, max: number, fallback: string): SubQuestion[] {
  const parsed = parseJson(raw) as { subQuestions?: unknown; gaps?: unknown } | null;
  const list = Array.isArray(parsed?.subQuestions) ? parsed.subQuestions : Array.isArray(parsed?.gaps) ? parsed.gaps : null;
  const out: SubQuestion[] = [];
  for (const item of list ?? []) {
    const q = typeof item === 'string' ? item : typeof item?.question === 'string' ? item.question : '';
    if (!q.trim()) continue;
    const queries = Array.isArray(item?.queries) ? item.queries.filter((s: unknown): s is string => typeof s === 'string' && !!s.trim()) : [];
    out.push({ question: q.trim().slice(0, 300), queries: (queries.length ? queries : [q]).slice(0, 3).map((s: string) => s.trim().slice(0, 200)) });
  }
  if (!out.length && fallback) out.push({ question: fallback.slice(0, 300), queries: [fallback.slice(0, 200)] });
  return out.slice(0, max);
}

async function inParallel<T>(items: T[], limit: number, run: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await run(items[i], i);
      }
    })
  );
}

export async function research(question: string, budget: ResearchBudget, deps: ResearchDeps): Promise<ResearchResult> {
  const sources: TurnSource[] = [];
  const seen = new Set<string>();
  const notes: string[] = [];
  let searches = 0;
  let pages = 0;
  const steps: TodoItem[] = [{ content: 'Plan the research', status: 'in_progress' }];
  const show = () => deps.progress(steps.map((s) => ({ ...s })));
  const check = () => {
    if (deps.signal.aborted) throw new Stopped();
  };
  show();

  // 1. Plan
  const plan = subQuestions(
    await deps.complete(
      'You plan research. Split the question into ' +
        `${Math.max(2, budget.maxSubQuestions - 2)} to ${budget.maxSubQuestions} sub-questions that together answer it fully (background, the main facts, differing views, recent developments, numbers), ` +
        'each with 1 to 3 web search queries (key words, not sentences). Reply with only JSON: {"subQuestions": [{"question": "...", "queries": ["...", "..."]}]}',
      question,
      1200
    ),
    budget.maxSubQuestions,
    question
  );
  check();
  steps[0].status = 'completed';

  const label = (q: string, n: number | null) => (n === null ? q : `${q} — ${n} source${n === 1 ? '' : 's'}`);

  // 2-3. Search, read and note, for each sub-question
  const investigate = async (sub: SubQuestion, step: TodoItem) => {
    check();
    step.status = 'in_progress';
    show();
    const mine: TurnSource[] = [];
    const add = (source: CitationSource, text: string) => {
      const s: TurnSource = { index: (deps.firstIndex ?? 1) + sources.length, source, text };
      sources.push(s);
      mine.push(s);
    };
    if (deps.knowledge) {
      for (const k of await deps.knowledge(sub.question).catch(() => [])) {
        const key = `${k.source.kind}:${k.source.id ?? k.source.title}:${k.source.page ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        add(k.source, k.text);
      }
    }
    const found: SearchResult[] = [];
    for (const q of sub.queries) {
      if (searches >= budget.maxSearches) break;
      check();
      searches++;
      found.push(...(await deps.search(q).catch(() => [])));
    }
    let read = 0;
    // A page is claimed when it's read, so sub-questions running at once share what they found
    const candidates = found.filter((r, i) => !seen.has(r.url) && found.findIndex((o) => o.url === r.url) === i);
    await inParallel(candidates, 3, async (r) => {
      if (seen.has(r.url) || read >= PAGES_PER_QUESTION || pages >= budget.maxPages || deps.signal.aborted) return;
      seen.add(r.url);
      read++;
      pages++;
      try {
        const page = await deps.read(r.url, sub.question, PAGE_TOKENS);
        if (page.text.trim()) add({ kind: 'url', url: page.url, title: page.title || r.title }, page.text);
      } catch {
        if (r.snippet) add({ kind: 'url', url: r.url, title: r.title }, r.snippet);
      }
      step.content = label(sub.question, mine.length);
      show();
    });
    check();
    if (!mine.length) {
      notes.push(`### ${sub.question}\nNo sources were found.`);
    } else {
      const body = mine.map((s) => `<source id="${s.index}" title="${s.source.title.replace(/"/g, "'")}">\n${s.text}\n</source>`).join('\n');
      const note = await deps.complete(
        'You take research notes. From the sources, write the evidence that answers the sub-question: concise bullet points of facts, figures, dates and views, ' +
          'each ending with the number of its source in square brackets, like [3]. Note where sources disagree, and what the sources do not answer. Use only the sources.',
        `Sub-question: ${sub.question}\n\n${body}`,
        1500
      );
      notes.push(`### ${sub.question}\n${note.trim()}`);
    }
    step.status = 'completed';
    step.content = label(sub.question, mine.length);
    show();
  };

  try {
    const planned = plan.map((p) => ({ sub: p, step: { content: p.question, status: 'pending' } as TodoItem }));
    steps.push(...planned.map((p) => p.step));
    show();
    await inParallel(planned, CONCURRENCY, (p) => investigate(p.sub, p.step));

    // 4. Gaps: search again where evidence is missing
    for (let round = 0; round < budget.gapRounds && searches < budget.maxSearches && pages < budget.maxPages; round++) {
      check();
      const gapStep: TodoItem = { content: 'Check for gaps', status: 'in_progress' };
      steps.push(gapStep);
      show();
      const gaps = subQuestions(
        await deps.complete(
          'You review research notes for gaps: what the question needs that the notes lack or leave unsupported. ' +
            'Reply with only JSON: {"gaps": [{"question": "...", "queries": ["..."]}]} with at most 3 gaps, or {"gaps": []} if the notes are enough.',
          `Question: ${question}\n\nNotes:\n${notes.join('\n\n')}`,
          800
        ),
        3,
        ''
      );
      gapStep.status = 'completed';
      gapStep.content = gaps.length ? `Check for gaps — ${gaps.length} more to look into` : 'Check for gaps — none';
      if (!gaps.length) {
        show();
        break;
      }
      const more = gaps.map((g) => ({ sub: g, step: { content: g.question, status: 'pending' } as TodoItem }));
      steps.push(...more.map((m) => m.step));
      show();
      await inParallel(more, CONCURRENCY, (m) => investigate(m.sub, m.step));
    }
  } catch (err) {
    if (!(err instanceof Stopped)) throw err;
  }
  steps.push({ content: `Write the report from ${sources.length} sources`, status: deps.signal.aborted ? 'pending' : 'in_progress' });
  show();
  return { sources, notes: notes.join('\n\n'), subQuestions: steps.slice(1).map((s) => s.content), searches };
}

/** The writer's instructions: a long, sectioned report from the notes, as a Markdown document. */
export function reportPrompt(result: ResearchResult): string {
  const list = result.sources.map((s) => `[${s.index}] ${s.source.title}${s.source.url ? ` — ${s.source.url}` : ''}`).join('\n');
  return [
    'You are writing a research report from the research notes below. Write it in the language of the question.',
    '- Write a thorough report of at least 1,200 words: a title, a short summary of the findings, sections by theme with ## headings, and a conclusion. Use tables where they help compare.',
    '- Support every claim with its sources, cited inline as [n] with the numbers in the notes. Cite as many different sources as are relevant. Don\'t invent facts or sources; say where the evidence is thin or disputed.',
    '- Put the whole report in one Markdown document artifact, so it opens in the side panel and can be exported:',
    '```markdown id="research-report" title="<the report title>"',
    '...the report...',
    '```',
    '- End the report with a "## Sources" section listing the sources you cited, as "[n] Title — URL".',
    '- Before the document, write one or two sentences on what you found; nothing after it.',
    '',
    '<research_notes>',
    result.notes,
    '</research_notes>',
    '',
    '<sources>',
    list,
    '</sources>',
  ].join('\n');
}
