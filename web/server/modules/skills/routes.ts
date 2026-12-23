import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerContext } from '../../context';
import { currentUser, requireUser } from '../../auth/rbac';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { dispositionFilename } from '../files/routes';

/** Largest skill package upload. */
const MAX_PACKAGE_BYTES = 25 * 1024 * 1024;

const SkillPayload = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(100),
  description: z.string().max(500).default(''),
  body: z.string().min(1).max(100_000),
});

/** /api/skills — same `{ success, skill(s) }` shape the desktop's skill slice expects. */
export async function skillRoutes(app: FastifyInstance, ctx: ServerContext): Promise<void> {
  app.addHook('preHandler', requireUser);

  app.get('/', async (req) => ({ success: true, skills: await ctx.skills.list(currentUser(req).id) }));

  app.get('/:id', async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const skill = await ctx.skills.find(currentUser(req).id, id);
    if (!skill) throw notFound('Skill');
    return { success: true, skill };
  });

  app.post('/', async (req, reply) => {
    const skill = await ctx.skills.create(currentUser(req).id, SkillPayload.parse(req.body));
    reply.code(201);
    return { success: true, skill };
  });

  app.put('/:id', async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const body = SkillPayload.parse({ ...(req.body as object), id });
    return { success: true, skill: await ctx.skills.update(currentUser(req).id, body) };
  });

  app.delete('/:id', async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const me = currentUser(req);
    await ctx.skills.delete(me.id, id, me.role === 'admin');
    return { success: true };
  });

  // A skill package (.zip / .skill with a SKILL.md, or a .md); admins can share it with everyone
  app.post('/import', { bodyLimit: MAX_PACKAGE_BYTES + 1024 * 1024 }, async (req, reply) => {
    const me = currentUser(req);
    const { replace, shared } = z
      .object({ replace: z.enum(['0', '1']).optional(), shared: z.enum(['0', '1']).optional() })
      .parse(req.query);
    if (shared === '1' && me.role !== 'admin') throw forbidden('Only admins can share skills with everyone.');
    const part = await req.file({ limits: { fileSize: MAX_PACKAGE_BYTES, files: 1 } });
    if (!part) throw badRequest('No file in the request.', 'no_file');
    const data = await part.toBuffer().catch((err: Error & { code?: string }) => {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw badRequest(`The package is larger than ${MAX_PACKAGE_BYTES / (1024 * 1024)} MB.`, 'file_too_large');
      throw err;
    });
    const skill = await ctx.skills.importPackage(shared === '1' ? null : me.id, { name: part.filename, data }, replace === '1');
    reply.code(201);
    return { success: true, skill };
  });

  app.get('/:id/export', async (req, reply) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const pkg = await ctx.skills.exportPackage(currentUser(req).id, id);
    reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; ${dispositionFilename(pkg.name)}`)
      .header('Cache-Control', 'private, no-store');
    return reply.send(pkg.data);
  });

  // Load automatically when a task matches, or only by /command
  app.patch('/:id', async (req) => {
    const { id } = z.object({ id: z.string() }).parse(req.params);
    const { autoLoad } = z.object({ autoLoad: z.boolean() }).parse(req.body);
    const me = currentUser(req);
    return { success: true, skill: await ctx.skills.setAutoLoad(me.id, id, autoLoad, me.role === 'admin') };
  });
}
