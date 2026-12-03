import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { correctTranscriptSpelling } from '@tadvingari/ai';
import { estimateOp } from '@tadvingari/billing';
import { AI_JOB_TYPES, AppError, OP_COSTS, aiEstimateBodySchema, languageSchema, tokenOpSchema, type AiJobType } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { aiRequestSchemas, estimatePrepared, isAiOp, listVoices, prepareOp, runOp } from '../../services/editor/ai';
import { ownerContext } from '../../services/editor/common';
import { availableTokens, contextWallet, jobToDto } from '../../services/editor/jobs';

/**
 * Route area `ai` — AI operations paid with tokens.
 *
 *   GET  /v1/ai/ops                 op catalogue (price per unit, Persian labels, confirmation flag)
 *   GET  /v1/ai/voices?language=fa  TTS voices of the configured provider for the voice picker
 *                                   → { voices: [{ id, nameFa, language, gender, default }] }
 *   GET  /v1/ai/estimate?op=&seconds=&count=   generic estimate + wallet availability
 *   POST /v1/ai/estimate            same, JSON body (shared aiEstimateBodySchema)
 *   POST /v1/ai/spellfix            free, rate-limited LLM proofreading of caption words edited in the
 *                                   editor: { words: string[], context? } → { corrections: [{ index, text }] }
 *   POST /v1/ai/:op/estimate        exact estimate for a concrete request (media length resolved server-side)
 *   POST /v1/ai/:op                 run: transcribe, silence_cut, tts, director, text_to_video, long_to_shorts,
 *                                   translate, dub, image_gen, video_gen, bg_remove, cover
 *                                   → 202 { job, reservedTokens, estimate }; 402 INSUFFICIENT_TOKENS with a top-up hint.
 *                                   `video_gen` first renders a preview (no charge) and waits for
 *                                   `POST /v1/jobs/:id/confirm`, which reserves the tokens.
 * Wallet: the personal wallet, or the team's shared wallet with `X-Team-Id` (needs `wallet.spend`).
 */

const estimateQuerySchema = z.object({
  op: tokenOpSchema,
  seconds: z.coerce.number().min(0).max(6 * 3600).optional(),
  count: z.coerce.number().int().min(1).max(100).optional(),
  teamId: z.string().optional(),
});

const spellfixBodySchema = z.object({
  words: z.array(z.string().trim().min(1).max(60)).min(1).max(2000),
  context: z.string().trim().max(300).optional(),
  teamId: z.string().optional(),
});

const aiRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'ai' }));

  app.get('/ops', async () => ({
    ops: AI_JOB_TYPES.map((op) => ({ op, ...OP_COSTS[op] })),
  }));

  app.get('/voices', async (req) => {
    const { query } = validate(req, { query: z.object({ language: languageSchema.optional() }) });
    return { voices: listVoices(app, query.language) };
  });

  async function genericEstimate(req: Parameters<typeof ownerContext>[0], input: { op: z.infer<typeof tokenOpSchema>; seconds?: number; count?: number }) {
    const ctx = await ownerContext(req, 'projects.view');
    const est = await estimateOp(app.db, input.op, { seconds: input.seconds, count: input.count });
    const wallet = await contextWallet(app, ctx);
    const available = await availableTokens(app.db, wallet.id, app.now());
    return { ...est, available, sufficient: available >= est.tokens };
  }

  app.get('/estimate', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: estimateQuerySchema });
    return genericEstimate(req, query);
  });

  app.post('/estimate', { preHandler: app.requireUser }, async (req) => {
    const { body } = validate(req, { body: aiEstimateBodySchema });
    return genericEstimate(req, body);
  });

  app.post('/spellfix', { preHandler: app.requireUser, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { body } = validate(req, { body: spellfixBodySchema });
    try {
      const words = body.words.map((text, i) => ({ text, start: i, end: i + 1 }));
      const res = await correctTranscriptSpelling(app.ai.llm, words, body.context ? { context: body.context } : {});
      return { corrections: res.changed.map((index) => ({ index, text: res.words[index]!.text })) };
    } catch (err) {
      if (err instanceof AppError) throw err;
      req.log.warn({ err }, 'spellfix failed');
      throw new AppError('SERVICE_UNAVAILABLE', { messageFa: 'اصلاح املایی هوشمند فعلاً در دسترس نیست؛ کمی بعد دوباره تلاش کنید.' });
    }
  });

  function opParam(raw: unknown): AiJobType {
    const op = typeof raw === 'string' ? raw : '';
    if (!isAiOp(op)) throw new AppError('NOT_FOUND', { messageFa: 'این عملیات هوش مصنوعی وجود ندارد.', details: { op, supported: Object.keys(aiRequestSchemas) } });
    return op;
  }

  app.post('/:op/estimate', { preHandler: app.requireUser }, async (req) => {
    const op = opParam((req.params as { op?: unknown }).op);
    const ctx = await ownerContext(req, 'projects.view');
    const prepared = await prepareOp(app, ctx, op, req.body);
    return estimatePrepared(app, ctx, prepared);
  });

  app.post('/:op', { preHandler: app.requireUser, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const op = opParam((req.params as { op?: unknown }).op);
    const ctx = await ownerContext(req, 'wallet.spend');
    const prepared = await prepareOp(app, ctx, op, req.body);
    const res = await runOp(app, ctx, prepared);
    return reply.status(202).send({ job: await jobToDto(app, res.job), reservedTokens: res.reservedTokens, estimate: res.estimate });
  });
};

export default aiRoutes;
