import { relations } from 'drizzle-orm';
import { users, refreshTokens } from './users';
import { teams, teamMembers, teamInvites } from './teams';
import { wallets, tokenLots, tokenReservations, walletTransactions, subscriptions, payments, invoices } from './billing';
import { assets, projects, projectVersions, transcripts, musicTracks } from './media';
import { jobs } from './jobs';
import { brandKits, apiKeys } from './brand';
import { marketplaceTemplates, templatePurchases } from './marketplace';

/* Relations for Drizzle's relational query API (`db.query.<table>.findMany({ with: … })`). */

export const usersRelations = relations(users, ({ one, many }) => ({
  wallet: one(wallets, { fields: [users.id], references: [wallets.userId] }),
  memberships: many(teamMembers),
  refreshTokens: many(refreshTokens),
  projects: many(projects),
}));

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, { fields: [refreshTokens.userId], references: [users.id] }),
}));

export const teamsRelations = relations(teams, ({ one, many }) => ({
  owner: one(users, { fields: [teams.ownerId], references: [users.id] }),
  members: many(teamMembers),
  invites: many(teamInvites),
  wallet: one(wallets, { fields: [teams.id], references: [wallets.teamId] }),
  apiKeys: many(apiKeys),
  brandKits: many(brandKits),
}));

export const teamMembersRelations = relations(teamMembers, ({ one }) => ({
  team: one(teams, { fields: [teamMembers.teamId], references: [teams.id] }),
  user: one(users, { fields: [teamMembers.userId], references: [users.id] }),
}));

export const teamInvitesRelations = relations(teamInvites, ({ one }) => ({
  team: one(teams, { fields: [teamInvites.teamId], references: [teams.id] }),
}));

export const walletsRelations = relations(wallets, ({ one, many }) => ({
  user: one(users, { fields: [wallets.userId], references: [users.id] }),
  team: one(teams, { fields: [wallets.teamId], references: [teams.id] }),
  lots: many(tokenLots),
  reservations: many(tokenReservations),
  transactions: many(walletTransactions),
}));

export const tokenLotsRelations = relations(tokenLots, ({ one }) => ({
  wallet: one(wallets, { fields: [tokenLots.walletId], references: [wallets.id] }),
}));

export const tokenReservationsRelations = relations(tokenReservations, ({ one }) => ({
  wallet: one(wallets, { fields: [tokenReservations.walletId], references: [wallets.id] }),
}));

export const walletTransactionsRelations = relations(walletTransactions, ({ one }) => ({
  wallet: one(wallets, { fields: [walletTransactions.walletId], references: [wallets.id] }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, { fields: [subscriptions.userId], references: [users.id] }),
  team: one(teams, { fields: [subscriptions.teamId], references: [teams.id] }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  user: one(users, { fields: [payments.userId], references: [users.id] }),
  wallet: one(wallets, { fields: [payments.walletId], references: [wallets.id] }),
}));

export const invoicesRelations = relations(invoices, ({ one }) => ({
  payment: one(payments, { fields: [invoices.paymentId], references: [payments.id] }),
}));

export const assetsRelations = relations(assets, ({ one }) => ({
  user: one(users, { fields: [assets.userId], references: [users.id] }),
  team: one(teams, { fields: [assets.teamId], references: [teams.id] }),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  user: one(users, { fields: [projects.userId], references: [users.id] }),
  team: one(teams, { fields: [projects.teamId], references: [teams.id] }),
  currentVersion: one(projectVersions, { fields: [projects.currentVersionId], references: [projectVersions.id] }),
  thumbnail: one(assets, { fields: [projects.thumbnailAssetId], references: [assets.id] }),
  versions: many(projectVersions, { relationName: 'project_versions' }),
  jobs: many(jobs),
}));

export const projectVersionsRelations = relations(projectVersions, ({ one }) => ({
  project: one(projects, { fields: [projectVersions.projectId], references: [projects.id], relationName: 'project_versions' }),
}));

export const transcriptsRelations = relations(transcripts, ({ one }) => ({
  asset: one(assets, { fields: [transcripts.assetId], references: [assets.id] }),
  project: one(projects, { fields: [transcripts.projectId], references: [projects.id] }),
}));

export const musicTracksRelations = relations(musicTracks, ({ one }) => ({
  asset: one(assets, { fields: [musicTracks.assetId], references: [assets.id] }),
}));

export const jobsRelations = relations(jobs, ({ one }) => ({
  user: one(users, { fields: [jobs.userId], references: [users.id] }),
  project: one(projects, { fields: [jobs.projectId], references: [projects.id] }),
  reservation: one(tokenReservations, { fields: [jobs.reservationId], references: [tokenReservations.id] }),
}));

export const brandKitsRelations = relations(brandKits, ({ one }) => ({
  team: one(teams, { fields: [brandKits.teamId], references: [teams.id] }),
  logo: one(assets, { fields: [brandKits.logoAssetId], references: [assets.id] }),
}));

export const apiKeysRelations = relations(apiKeys, ({ one }) => ({
  team: one(teams, { fields: [apiKeys.teamId], references: [teams.id] }),
}));

export const marketplaceTemplatesRelations = relations(marketplaceTemplates, ({ one, many }) => ({
  author: one(users, { fields: [marketplaceTemplates.authorId], references: [users.id] }),
  purchases: many(templatePurchases),
}));

export const templatePurchasesRelations = relations(templatePurchases, ({ one }) => ({
  template: one(marketplaceTemplates, { fields: [templatePurchases.marketplaceTemplateId], references: [marketplaceTemplates.id] }),
  buyer: one(users, { fields: [templatePurchases.buyerId], references: [users.id] }),
}));
