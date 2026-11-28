/**
 * Whether this is the iPhone app's build (see `vite.config.ts`). Known as the
 * code is built, so what only one client needs is left out of the other's.
 */
export const IS_IPHONE_APP = import.meta.env.MODE === 'iphone'
