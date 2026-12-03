import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { getInvoice, invoiceToDto, listInvoices, renderInvoiceHtml, setInvoiceBuyer, type InvoiceRow } from '@tadvingari/billing';
import { AppError, idParamSchema, invoiceBuyerSchema, isUuid } from '@tadvingari/shared';
import { validate } from '../../lib/validate';
import { canAccessOwned, resolveBillingContext, signResource, verifyResourceSignature } from '../wallet/context';

const LINK_TTL_SEC = 15 * 60;

const listQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), teamId: z.string().optional() });
const htmlQuerySchema = z.object({ exp: z.coerce.number().int().optional(), sig: z.string().optional(), print: z.enum(['1', '0']).optional() });

function invoiceDto(inv: InvoiceRow) {
  return { ...invoiceToDto(inv), vatPercent: inv.vatPercent, fiscalYear: inv.fiscalYear, seller: inv.seller };
}

/**
 * Route area `invoices` — official invoices (فاکتور رسمی): list, detail, buyer legal info, and the
 * printable RTL HTML (Bearer auth, or a short-lived signed link for opening in a new tab).
 * Mounted at `/v1/invoices`.
 */
const invoicesRoutes: FastifyPluginAsync = async (app) => {
  app.get('/_health', async () => ({ ok: true, area: 'invoices' }));

  async function loadOwned(id: string, userId: string): Promise<InvoiceRow> {
    const inv = isUuid(id) ? await getInvoice(app.db, id) : null;
    if (!inv || !(await canAccessOwned(app, userId, inv))) throw new AppError('NOT_FOUND', { messageFa: 'فاکتور پیدا نشد.' });
    return inv;
  }

  app.get('/', { preHandler: app.requireUser }, async (req) => {
    const { query } = validate(req, { query: listQuerySchema });
    const ctx = await resolveBillingContext(app, req, 'team.billing');
    return { items: (await listInvoices(app.db, { userId: ctx.userId, teamId: ctx.teamId }, { limit: query.limit })).map(invoiceDto) };
  });

  app.get('/:id', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    return invoiceDto(await loadOwned(params.id, req.user!.id));
  });

  /** Complete buyer legal info (company name, national ID / economic code, address, postal code) once. */
  app.put('/:id/buyer', { preHandler: app.requireUser }, async (req) => {
    const { params, body } = validate(req, { params: idParamSchema, body: invoiceBuyerSchema });
    const inv = await loadOwned(params.id, req.user!.id);
    return invoiceDto(await setInvoiceBuyer(app.db, inv.id, body));
  });

  /** Short-lived signed URL of the printable HTML (for `window.open`). */
  app.get('/:id/link', { preHandler: app.requireUser }, async (req) => {
    const { params } = validate(req, { params: idParamSchema });
    const inv = await loadOwned(params.id, req.user!.id);
    const exp = Math.floor(app.now().getTime() / 1000) + LINK_TTL_SEC;
    const sig = signResource(app.env.JWT_SECRET, `invoice:${inv.id}`, exp);
    const url = new URL(`/v1/invoices/${inv.id}/html`, app.env.PUBLIC_BASE_URL);
    url.searchParams.set('exp', String(exp));
    url.searchParams.set('sig', sig);
    return { url: url.toString(), expiresAt: new Date(exp * 1000).toISOString() };
  });

  /** Printable RTL HTML. Auth: Bearer token or `?exp&sig` from `/link`. */
  app.get('/:id/html', { preHandler: app.optionalUser }, async (req, reply) => {
    const { params, query } = validate(req, { params: idParamSchema, query: htmlQuerySchema });
    let inv: InvoiceRow;
    if (req.user) {
      inv = await loadOwned(params.id, req.user.id);
    } else {
      if (query.exp === undefined || !query.sig) throw new AppError('UNAUTHORIZED');
      if (!verifyResourceSignature(app.env.JWT_SECRET, `invoice:${params.id}`, query.exp, query.sig, app.now().getTime())) {
        throw new AppError('FORBIDDEN', { messageFa: 'پیوند فاکتور نامعتبر یا منقضی شده است.' });
      }
      const found = isUuid(params.id) ? await getInvoice(app.db, params.id) : null;
      if (!found) throw new AppError('NOT_FOUND', { messageFa: 'فاکتور پیدا نشد.' });
      inv = found;
    }
    return reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'private, no-store')
      .header('x-robots-tag', 'noindex')
      .send(renderInvoiceHtml(inv, { autoPrint: query.print === '1' }));
  });
};

export default invoicesRoutes;
