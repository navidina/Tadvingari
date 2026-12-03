import { Agent, fetch as undiciFetch } from 'undici';
import { guardedLookup } from './ssrf';

/*
 * `fetch` whose connections resolve through `guardedLookup`: every address is checked at connect
 * time, so a host that answered public during validation cannot be re-resolved to loopback,
 * private or link-local (DNS rebinding). IP-literal hosts never reach a lookup, so callers must
 * still validate the URL itself (`assertSafeUrlSyntax` / `isPrivateAddress`).
 */

let agent: Agent | null = null;

export const guardedFetch: typeof fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
  undiciFetch(input as never, { ...(init as object), dispatcher: (agent ??= new Agent({ connections: 16, connect: { lookup: guardedLookup as never } })) } as never)) as unknown as typeof fetch;
