import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { createGateway, type PaymentGateway } from '@tadvingari/billing';
import { createProviders, type AiProviders } from '@tadvingari/ai';
import { DEFAULT_QUEUE_PREFIX, enqueueJob, ProgressHub, type EnqueueOptions, type JobPayload } from '@tadvingari/queue';
import type { JobType } from '@tadvingari/shared';
import { createSmsSender, type SmsSender } from '../lib/sms';
import type { AppDeps } from '../types';

/** Decorates the app with deps (db, redis, storage, env), lazy providers and queue helpers. */
async function corePlugin(app: FastifyInstance, deps: AppDeps): Promise<void> {
  app.decorate('deps', deps);
  app.decorate('env', deps.env);
  app.decorate('db', deps.db);
  app.decorate('redis', deps.redis);
  app.decorate('storage', deps.storage);
  app.decorate('now', deps.now ?? (() => new Date()));

  let sms: SmsSender | undefined = deps.sms;
  let ai: AiProviders | undefined = deps.ai;
  let payments: PaymentGateway | undefined = deps.payments;
  let hub: ProgressHub | undefined;

  app.decorate('sms', {
    getter() {
      return (sms ??= createSmsSender(deps.env));
    },
  });
  app.decorate('ai', {
    getter() {
      return (ai ??= createProviders(deps.env));
    },
  });
  app.decorate('payments', {
    getter() {
      return (payments ??= createGateway(deps.env));
    },
  });
  app.decorate('progressHub', {
    getter() {
      return (hub ??= new ProgressHub(deps.redis));
    },
  });

  const prefix = deps.queuePrefix ?? DEFAULT_QUEUE_PREFIX;
  app.decorate('enqueue', function enqueue<T extends JobType>(payload: JobPayload<T>, opts: EnqueueOptions = {}) {
    return enqueueJob(deps.redis, payload, { prefix, ...opts });
  });

  app.addHook('onClose', async () => {
    if (hub) await hub.close();
  });
}

export default fp(corePlugin, { name: 'tadvingari-core' });
