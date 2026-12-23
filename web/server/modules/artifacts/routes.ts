import crypto from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ServerContext } from '../../context';
import { chats, messages, publishedArtifacts, users } from '../../db/schema';
import { forbidden, notFound } from '../../lib/errors';
import { currentUser, requireUser } from '../../auth/rbac';
import { uuidv7 } from '../../lib/ids';
import { ChatRepo, pathTo } from '../chats/repo';
import { conversationArtifacts, type ArtifactEntry } from '../../../../src/utils/artifacts';
import { PublishArtifactRequest, type ArtifactDetail, type ArtifactSummary, type PublishedArtifactView } from '../../../shared/artifacts';
import type { MessagePart } from '../../../../src/types/turn.types';

/** Chats scanned for the gallery at most (the most recently active ones with code blocks). */
const GALLERY_CHATS = 300;
const TokenParams = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });

const textOf = (parts: MessagePart[]) => parts.map((p) => (p.type === 'text' ? p.text : '')).join('');

/** A chat's artifacts along the path it shows. */
async function chatArtifacts(repo: ChatRepo, chat: { id: string; currentLeafId: string | null }): Promise<{ entries: ArtifactEntry[]; times: Map<string, Date> }> {
  const rows = await repo.messages(chat.id);
  const path = pathTo(rows, chat.currentLeafId).filter((m) => m.role === 'assistant' && m.status !== 'streaming');
  const { entries } = conversationArtifacts(path.map((m) => ({ id: m.id, text: textOf(m.parts) })));
  return { entries, times: new Map(path.map((m) => [m.id, m.createdAt])) };
}

function summary(chat: { id: string; title: string }, entry: ArtifactEntry, times: Map<string, Date>, token: string | null): ArtifactDetail {
  const latest = entry.versions[entry.versions.length - 1];
  return {
    chatId: chat.id,
    chatTitle: chat.title,
    key: entry.key,
    kind: latest.artifact.kind,
    language: latest.artifact.language,
    title: latest.artifact.title,
    versions: entry.versions.length,
    updatedAt: (times.get(latest.messageId) ?? new Date()).toISOString(),
    token,
    code: latest.artifact.code,
  };
}

/** /api/artifacts — the user's artifacts across chats, and publishing them. */
export async function artifactRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  app.addHook('preHandler', requireUser);
  const repo = new ChatRepo(ctx.db);

  // The gallery: every artifact of the user's chats (latest versions), newest first
  app.get('/', async (req): Promise<{ artifacts: ArtifactSummary[] }> => {
    const me = currentUser(req);
    const { q, kind } = z.object({ q: z.string().max(200).optional(), kind: z.string().max(20).optional() }).parse(req.query);
    // Only chats with a code block in a reply
    const candidates = await ctx.db
      .selectDistinct({ id: chats.id, title: chats.title, currentLeafId: chats.currentLeafId, updatedAt: chats.updatedAt })
      .from(chats)
      .innerJoin(messages, eq(messages.chatId, chats.id))
      .where(
        and(
          eq(chats.userId, me.id),
          eq(chats.temporary, false),
          eq(messages.role, 'assistant'),
          sql`(claudia_parts_text(${messages.parts}) like '%' || chr(96) || chr(96) || chr(96) || '%')`
        )
      )
      .orderBy(desc(chats.updatedAt))
      .limit(GALLERY_CHATS);
    const published = new Map(
      (await ctx.db.select().from(publishedArtifacts).where(eq(publishedArtifacts.userId, me.id))).map((p) => [`${p.chatId}\n${p.artifactKey}`, p.token])
    );
    const out: ArtifactSummary[] = [];
    for (const chat of candidates) {
      const { entries, times } = await chatArtifacts(repo, chat);
      for (const entry of entries) {
        const { code: _code, ...item } = summary(chat, entry, times, published.get(`${chat.id}\n${entry.key}`) ?? null);
        out.push(item);
      }
    }
    const needle = q?.trim().toLowerCase();
    return {
      artifacts: out
        .filter((a) => (!kind || a.kind === kind) && (!needle || a.title.toLowerCase().includes(needle) || a.chatTitle.toLowerCase().includes(needle)))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  });

  // One artifact's latest version (to open it from the gallery)
  app.get('/item', async (req): Promise<{ artifact: ArtifactDetail }> => {
    const me = currentUser(req);
    const { chatId, key } = PublishArtifactRequest.parse(req.query);
    const chat = await repo.getOwned(me.id, chatId);
    const { entries, times } = await chatArtifacts(repo, chat);
    const entry = entries.find((e) => e.key === key);
    if (!entry) throw notFound('Artifact');
    const [pub] = await ctx.db
      .select({ token: publishedArtifacts.token })
      .from(publishedArtifacts)
      .where(and(eq(publishedArtifacts.chatId, chat.id), eq(publishedArtifacts.artifactKey, key)));
    return { artifact: summary(chat, entry, times, pub?.token ?? null) };
  });

  // Publish (or refresh) an artifact's latest version; the link stays the same
  app.post('/publish', async (req) => {
    const me = currentUser(req);
    const { chatId, key } = PublishArtifactRequest.parse(req.body);
    if ((await ctx.settings.get('artifacts')).publish === 'off') throw forbidden('Publishing artifacts is turned off.', 'artifacts_publish_off');
    await ctx.access.require(me, 'chat.share');
    const chat = await repo.getOwned(me.id, chatId);
    const { entries } = await chatArtifacts(repo, chat);
    const entry = entries.find((e) => e.key === key);
    if (!entry) throw notFound('Artifact');
    const latest = entry.versions[entry.versions.length - 1].artifact;
    const values = { kind: latest.kind, language: latest.language, title: latest.title.slice(0, 200), code: latest.code, updatedAt: new Date() };
    const [row] = await ctx.db
      .insert(publishedArtifacts)
      .values({ id: uuidv7(), token: crypto.randomBytes(18).toString('base64url'), userId: me.id, chatId: chat.id, artifactKey: key, ...values })
      .onConflictDoUpdate({ target: [publishedArtifacts.chatId, publishedArtifacts.artifactKey], set: values })
      .returning();
    return { token: row.token };
  });

  app.delete('/published/:token', async (req) => {
    const me = currentUser(req);
    const { token } = TokenParams.parse(req.params);
    const [row] = await ctx.db
      .delete(publishedArtifacts)
      .where(and(eq(publishedArtifacts.token, token), eq(publishedArtifacts.userId, me.id)))
      .returning({ id: publishedArtifacts.id });
    if (!row) throw notFound('Published artifact');
    return { ok: true };
  });
}

async function readPublished(ctx: ServerContext, req: FastifyRequest): Promise<(typeof publishedArtifacts.$inferSelect & { author: string }) | null> {
  const parsed = TokenParams.safeParse(req.params);
  if (!parsed.success) return null;
  const mode = (await ctx.settings.get('artifacts')).publish;
  if (mode === 'off') return null;
  // Inside the organization only: a signed-in, approved user
  if (mode === 'org' && (!req.user || req.user.role === 'pending')) return null;
  const [row] = await ctx.db
    .select({ artifact: publishedArtifacts, author: users.name })
    .from(publishedArtifacts)
    .innerJoin(users, eq(users.id, publishedArtifacts.userId))
    .where(eq(publishedArtifacts.token, parsed.data.token));
  return row ? { ...row.artifact, author: row.author } : null;
}

/** /api/published/:token — a published artifact, for whoever the admin's setting allows; remixing it into a chat. */
export async function publishedArtifactRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  app.get(
    '/:token',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `published:${req.ip}` } } },
    async (req, reply): Promise<{ artifact: PublishedArtifactView }> => {
      const row = await readPublished(ctx, req);
      if (!row) throw notFound('Published artifact');
      reply.header('Cache-Control', 'no-store');
      reply.header('X-Robots-Tag', 'noindex, nofollow');
      return {
        artifact: { token: row.token, kind: row.kind, language: row.language, title: row.title, code: row.code, author: row.author, updatedAt: row.updatedAt.toISOString() },
      };
    }
  );

  // A new chat of the signed-in user holding the artifact, to build on
  app.post('/:token/remix', { preHandler: requireUser }, async (req, reply) => {
    const me = currentUser(req);
    const row = await readPublished(ctx, req);
    if (!row) throw notFound('Published artifact');
    const fenceLang = row.kind === 'code' || row.kind === 'html' || row.kind === 'svg' ? row.language || row.kind : row.kind === 'react' ? row.language || 'jsx' : row.kind;
    const fence = row.code.includes('```') ? '~~~~' : '```';
    const id = (row.artifactKey.startsWith('id:') ? row.artifactKey.slice(3) : row.title).replace(/"/g, "'");
    const chatId = uuidv7();
    const userId = uuidv7();
    const replyId = uuidv7();
    await ctx.db.transaction(async (tx) => {
      await tx.insert(chats).values({ id: chatId, userId: me.id, title: `${row.title} (remix)`.slice(0, 200), titleSet: true, currentLeafId: replyId });
      await tx.insert(messages).values({ id: userId, chatId, parentId: null, role: 'user', parts: [{ type: 'text', text: `Remix “${row.title}”.` }] });
      await tx.insert(messages).values({
        id: replyId,
        chatId,
        parentId: userId,
        role: 'assistant',
        parts: [
          {
            type: 'text',
            text: `Here is **${row.title}** by ${row.author}, to build on. Tell me what to change.\n\n${fence}${fenceLang} id="${id}" title="${row.title.replace(/"/g, "'")}"\n${row.code}\n${fence}`,
          },
        ],
      });
    });
    reply.code(201);
    return { chatId };
  });
}
