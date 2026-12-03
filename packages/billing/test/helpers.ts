import { randomInt } from 'node:crypto';
import { schema, type Database } from '@tadvingari/db';
import { createTestDatabase, type TestDatabase } from '@tadvingari/db/testing';

export async function createBillingTestDb(prefix: string, seed = true): Promise<TestDatabase> {
  return createTestDatabase(`billing_${prefix}`, { seed });
}

let counter = 0;
export async function createUser(db: Database, opts: { name?: string; role?: 'user' | 'admin' } = {}): Promise<{ id: string; phone: string }> {
  counter += 1;
  const phone = `0912${String(randomInt(0, 1000)).padStart(3, '0')}${String(counter).padStart(4, '0')}`;
  const [row] = await db
    .insert(schema.users)
    .values({ phone, name: opts.name ?? 'کاربر آزمایشی', role: opts.role ?? 'user' })
    .returning({ id: schema.users.id, phone: schema.users.phone });
  return row!;
}

export async function createTeam(db: Database, ownerId: string, name = 'تیم آزمایشی'): Promise<string> {
  const [team] = await db.insert(schema.teams).values({ name, ownerId }).returning({ id: schema.teams.id });
  await db.insert(schema.teamMembers).values({ teamId: team!.id, userId: ownerId, role: 'owner' });
  return team!.id;
}
