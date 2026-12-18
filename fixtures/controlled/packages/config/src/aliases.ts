/**
 * Compatibility aliases.
 *
 * These names predate the config package split. Two packages still import them
 * and are not scheduled for migration this quarter, so the aliases stay until
 * they move. Do not add new imports here.
 */

export { DEFAULT_RETRY_COUNT as DEFAULT_RETRIES } from './defaults'
export { DEFAULT_TIMEOUT_MS as DEFAULT_TIMEOUT } from './defaults'
