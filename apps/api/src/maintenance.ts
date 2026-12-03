/*
 * Periodic housekeeping owned by the API's services, exported for the worker's maintenance
 * scheduler (`@tadvingari/api/maintenance`). Both functions only need a database handle.
 *
 *   processAccountDeletions(db, now)  anonymize accounts whose deletion grace period (14 days) ended
 *   approveDueCommissions(db, {now})   pending affiliate commissions past the hold period → approved
 */
export { ACCOUNT_DELETION_GRACE_DAYS, processAccountDeletions } from './services/account-deletion';
export { approveDueCommissions } from './services/referrals';
