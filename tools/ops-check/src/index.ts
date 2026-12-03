/**
 * @tadvingari/ops-check — executable checks for docs/product SQL, deploy manifests and licences,
 * plus the KPI report CLI (`pnpm --filter @tadvingari/ops-check kpi`).
 */
export * from './sql-blocks';
export { DOCS, main as kpiMain, resultTable, runBlocks } from './kpi-cli';
export * from './deploy-check';
export * from './license-check';
export { PLACEHOLDER_ENV, runAllChecks } from './check-cli';
export { findOrphanedJobs, payloadFromRow, priorityLevel, requeueOrphanedJobs, type QueuedJobRow } from './requeue';
