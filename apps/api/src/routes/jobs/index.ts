import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eq, schema } from '@tadvingari/db';
import { AppError, idParamSchema, listJobsQuerySchema, type UserRole } from '@tadvingari/shared';
import { verifyAccessToken } from '../../lib/jwt';
import { validate } from '../../lib/validate';
import { ownerContext } from '../../services/editor/common';
import { cancelJob, confirmJob, jobToDto, listJobs, loadJob, renderDownload } from '../../services/editor/jobs';
import { signStreamToken, snapshotEvent, streamJobEvents, verifyStreamToken } from '../../services/editor/sse';

/**
 * Route area `jobs` — background job status for renders and AI operations.
 *
 *   GET  /v1/jobs                    my jobs (personal) or the team's (`X-Team-Id`); filters projectId/type/status
 *   GET  /v1/jobs/:id                job + Persian labels + download link for finished renders
 *   GET  /v1/jobs/:id/download       signed download URL of a finished render
 *   POST /v1/jobs/:id/cancel         cancel (releases reserved tokens)
 *   POST /v1/jobs/:id/confirm        confirm an `awaiting_confirmation` expensive op (reserves tokens, runs it)
 *   POST /v1/jobs/:id/stream-token   short-lived token for EventSource
 *   GET  /v1/jobs/:id/events         SSE progress stream (auth: Bearer, `?streamToken=` or `?token=<access JWT>`)
 */

const eventsQuerySchema = z.object({ token: z.string().max(4096).optional(), streamToken: z.string().max(512).optional() });

const jobsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'jobs' }));

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: listJobsQuerySchema.extend({ teamId: z.string().optional() }) });
    const ctx = await ownerContext(req, 'projects.view');
    const res = await listJobs(app, ctx, query);
    return { items: await Promise.all(res.items.map((j) => jobToDto(app, j))), nextCursor: res.nextCursor };
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    return { job: await jobToDto(app, await loadJob(app, req.user!.id, params.id)) };
  });

  app.get('/:id/download', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const job = await loadJob(app, req.user!.id, params.id);
    if (job.type !== 'render') throw new AppError('NOT_FOUND', { messageFa: 'این کار خروجی ویدیویی ندارد.' });
    if (job.status !== 'succeeded') throw new AppError('CONFLICT', { messageFa: 'رندر هنوز تمام نشده است.', details: { status: job.status } });
    const download = await renderDownload(app, job);
    if (!download) throw new AppError('NOT_FOUND', { messageFa: 'فایل خروجی پیدا نشد؛ ممکن است حذف شده باشد.' });
    return download;
  });

  app.post('/:id/cancel', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const job = await loadJob(app, req.user!.id, params.id, 'projects.edit');
    return { job: await jobToDto(app, await cancelJob(app, job)) };
  });

  app.post('/:id/confirm', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const job = await loadJob(app, req.user!.id, params.id, 'projects.edit');
    const res = await confirmJob(app, job, req.user!.id);
    return { job: await jobToDto(app, res.job), reservedTokens: res.reservedTokens };
  });

  app.post('/:id/stream-token', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const job = await loadJob(app, req.user!.id, params.id);
    const { token, expiresAt } = signStreamToken(app.env.JWT_SECRET, job.id, req.user!.id, app.now().getTime());
    return { streamToken: token, expiresAt: expiresAt.toISOString(), url: `/v1/jobs/${job.id}/events?streamToken=${encodeURIComponent(token)}` };
  });

  /** Bearer header, job-scoped stream token, or access JWT in the query string. */
  async function streamUser(req: FastifyRequest, jobId: string): Promise<string> {
    const { query } = validate(req, { query: eventsQuerySchema });
    const header = req.headers.authorization;
    const bearer = header && /^Bearer\s+(.+)$/i.exec(header.trim())?.[1];
    const accessToken = bearer || query.token;
    if (accessToken) {
      const v = await verifyAccessToken(accessToken, { secret: app.env.JWT_SECRET, issuer: app.env.JWT_ISSUER }, app.now());
      req.user = { id: v.userId, role: v.role as UserRole, sessionId: v.sessionId };
      return v.userId;
    }
    if (query.streamToken) {
      const userId = verifyStreamToken(app.env.JWT_SECRET, jobId, query.streamToken, app.now().getTime());
      if (!userId) throw new AppError('TOKEN_INVALID', { messageFa: 'لینک پیگیری پیشرفت منقضی شده است؛ صفحه را تازه کنید.' });
      return userId;
    }
    throw new AppError('UNAUTHORIZED');
  }

  app.get('/:id/events', async (req, reply) => {
    const { params } = validate(req, { params: idParamSchema });
    const userId = await streamUser(req, params.id);
    const job = await loadJob(app, userId, params.id);
    await streamJobEvents(req, reply, {
      subscribe: (handler) => app.progressHub.subscribe(job.id, handler),
      snapshot: async () => {
        const [row] = await app.db.select().from(schema.jobs).where(eq(schema.jobs.id, job.id));
        return snapshotEvent(row ?? job);
      },
    });
  });
};

export default jobsRoutes;
