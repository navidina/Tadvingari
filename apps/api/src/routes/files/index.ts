import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { Readable } from 'node:stream';
import { and, eq, isNull, or, schema, sql } from '@tadvingari/db';
import { AppError, type ErrorCode } from '@tadvingari/shared';
import { isLocalDiskStorage, isStorageError, type LocalDiskStorage, type StorageErrorCode } from '@tadvingari/storage';

/**
 * Route area `files` — signed object URLs of the local-disk storage driver (dev, tests and
 * single-node installs; with S3 the browser talks to the bucket directly and these routes 404).
 *
 *   GET|HEAD  /v1/files/:token   download/stream with HTTP Range (206) for video seeking
 *   POST      /v1/files/:token   upload: multipart field `file` (what `POST /v1/assets` returns)
 *   PUT       /v1/files/:token   upload: raw body
 *
 * The token is an HMAC-signed, expiring capability (see @tadvingari/storage signing.ts), so these
 * routes need no Bearer token — `<video src>` and cross-origin uploads work as-is.
 */

const STORAGE_TO_APP: Record<StorageErrorCode, ErrorCode> = {
  not_found: 'NOT_FOUND',
  forbidden: 'FORBIDDEN',
  expired: 'FORBIDDEN',
  too_large: 'UPLOAD_TOO_LARGE',
  bad_request: 'BAD_REQUEST',
  range_not_satisfiable: 'BAD_REQUEST',
  unavailable: 'SERVICE_UNAVAILABLE',
};

function toAppError(err: unknown, reply: FastifyReply): unknown {
  if (!isStorageError(err)) return err;
  for (const [k, v] of Object.entries(err.headers)) reply.header(k, v);
  return new AppError(STORAGE_TO_APP[err.code], { status: err.statusCode, messageFa: err.messageFa, message: err.message, details: { reason: err.code } });
}

function localStorageOf(req: FastifyRequest): LocalDiskStorage {
  const storage = req.server.storage;
  if (!isLocalDiskStorage(storage)) throw new AppError('NOT_FOUND', { messageFa: 'فایل پیدا نشد.' });
  return storage;
}

function tokenOf(req: FastifyRequest): string {
  // Wildcard param: signed tokens are longer than the router's parametric segment limit (100 chars).
  const token = (req.params as { '*'?: string })['*'] ?? '';
  if (!token || token.length > 4096 || token.includes('/')) throw new AppError('FORBIDDEN', { messageFa: 'لینک فایل معتبر نیست.' });
  return token;
}

const filesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'files' }));

  // Raw uploads (PUT/POST with a non-multipart body): hand the request stream to the storage driver.
  app.addContentTypeParser('*', (_req, payload, done) => done(null, payload));

  async function download(req: FastifyRequest, reply: FastifyReply, head: boolean) {
    const storage = localStorageOf(req);
    try {
      const res = await storage.openSignedDownload(tokenOf(req), { range: req.headers.range ?? null, head });
      reply.status(res.status).headers(res.headers);
      if (head || !res.body) return reply.send();
      return reply.send(res.body);
    } catch (err) {
      throw toAppError(err, reply);
    }
  }

  app.get('/*', { exposeHeadRoute: false }, (req, reply) => download(req, reply, false));
  app.head('/*', (req, reply) => download(req, reply, true));

  /**
   * A signed upload URL is a capability for ONE pending asset: once /complete claimed it (sniffed,
   * probed, priced from its duration) the URL must not write again, even before it expires.
   */
  async function assertUploadable(key: string): Promise<void> {
    const [row] = await app.db
      .select({ status: schema.assets.status })
      .from(schema.assets)
      .where(and(or(eq(schema.assets.storageKey, key), sql`${schema.assets.meta} ->> 'uploadKey' = ${key}`), isNull(schema.assets.deletedAt)))
      .limit(1);
    if (!row || row.status !== 'pending') {
      throw new AppError('FORBIDDEN', { messageFa: 'این لینک آپلود دیگر معتبر نیست؛ برای فایل تازه یک آپلود جدید شروع کنید.', details: { reason: 'upload_closed' } });
    }
  }

  async function upload(req: FastifyRequest, reply: FastifyReply) {
    const storage = localStorageOf(req);
    const token = tokenOf(req);
    let key: string;
    try {
      key = storage.verifyToken(token, 'put').k;
    } catch (err) {
      throw toAppError(err, reply);
    }
    await assertUploadable(key);
    let body: Readable;
    let contentType: string | undefined;
    if (req.isMultipart()) {
      const file = await req.file();
      if (!file || file.fieldname !== 'file') throw new AppError('BAD_REQUEST', { messageFa: 'فیلد file در درخواست نیست.' });
      body = file.file;
      contentType = file.mimetype;
    } else {
      body = req.body as Readable;
      if (!body || typeof (body as Readable).pipe !== 'function') throw new AppError('BAD_REQUEST', { messageFa: 'بدنهٔ درخواست خالی است.' });
      contentType = req.headers['content-type'];
    }
    try {
      // Browsers label some files generically; the signed content type is authoritative and the
      // real type is sniffed on /complete, so a generic client type is not a mismatch.
      const generic = !contentType || /^application\/octet-stream/i.test(contentType);
      const res = await storage.acceptSignedUpload(token, body, generic ? {} : { contentType });
      return reply.status(201).send({ ok: true, sizeBytes: res.sizeBytes, etag: res.etag ?? null });
    } catch (err) {
      throw toAppError(err, reply);
    }
  }

  app.post('/*', upload);
  app.put('/*', upload);
};

export default filesRoutes;
