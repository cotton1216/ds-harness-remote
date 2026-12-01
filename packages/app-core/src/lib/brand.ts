/**
 * Product naming for white-labelled builds.
 *
 * The Ruyi (如意) deployment ships the 小通 Bot team product instead of the
 * upstream DS-Bot, so the mobile clients must not hardcode the upstream name in
 * navigation. Forks that keep the upstream product can set
 * `EXPO_PUBLIC_BOT_NAME=DS-Bot` at build time; nothing else needs to change.
 *
 * Keep this a plain constant: it is inlined by Metro at bundle time and must
 * stay safe to evaluate in Node tests.
 */
const overrideBotName = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_BOT_NAME
  ? process.env.EXPO_PUBLIC_BOT_NAME
  : '').trim()

/** Display name of the Bot/team product, i.e. the second mode tab in the drawer. */
export const botProductName = overrideBotName.length > 0 ? overrideBotName : '小通 Bot'

/** True when the build keeps the upstream DS-Bot naming. */
export const usesUpstreamBotName = botProductName === 'DS-Bot'

const overrideAppName = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_APP_NAME
  ? process.env.EXPO_PUBLIC_APP_NAME
  : '').trim()

/** Display name of the app itself, used where the UI shows the product brand. */
export const appProductName = overrideAppName.length > 0 ? overrideAppName : '如意AI'
