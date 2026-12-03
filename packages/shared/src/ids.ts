import { customAlphabet, nanoid } from 'nanoid';

/** URL-safe random id for client-side entities (tracks, clips, caption segments). */
export function createId(prefix?: string, size = 12): string {
  const id = nanoid(size);
  return prefix ? `${prefix}_${id}` : id;
}

const codeAlphabet = customAlphabet('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 8);

/** Human-friendly code without ambiguous characters (referral codes, invite codes). */
export function createReadableCode(size = 8): string {
  return size === 8 ? codeAlphabet() : customAlphabet('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', size)();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True for RFC 4122 UUIDs (database primary keys are UUIDs). */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
