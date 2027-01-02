import 'dotenv/config'

const nodeEnv = process.env.NODE_ENV || 'development',
  production = nodeEnv === 'production',
  port = Number(process.env.PORT || 3000),
  appOrigin = process.env.APP_ORIGIN || 'http://localhost:' + port,
  proxySecret = process.env.PROXY_SECRET || '',
  databaseUrl = process.env.DATABASE_URL || '',
  vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject = process.env.VAPID_SUBJECT || ''

export const env = Object.freeze({
  nodeEnv,
  production,
  port,
  host: process.env.HOST || '0.0.0.0',
  appOrigin,
  proxySecret,
  databaseUrl,
  databaseCaBase64: process.env.DATABASE_CA_BASE64 || '',
  databaseSsl: process.env.DB_SSL === 'true',
  allowSqliteProduction: process.env.ALLOW_SQLITE_PRODUCTION === 'true',
  sqlitePath: process.env.SQLITE_PATH || './data/hd.sqlite',
  autoMigrate: process.env.AUTO_MIGRATE !== 'false',
  debugErrors: process.env.DEBUG_ERRORS === 'true',
  addressApiKey: process.env.ADDRESS_API_KEY || '',
  publicContactUrl: process.env.PUBLIC_CONTACT_URL || '',
  enablePrivateData: process.env.ENABLE_PRIVATE_DATA === 'true',
  enableDemoRates: process.env.ENABLE_DEMO_RATES === 'true',
  adminUsername: process.env.ADMIN_USERNAME,
  adminPassword: process.env.ADMIN_PASSWORD,
  vapidPublicKey,
  vapidPrivateKey,
  vapidSubject
})

export function validateServerConfig (config = env) {
  if (config.production && !config.appOrigin.startsWith('https://'))
    throw Error('APP_ORIGIN cần HTTPS ở production')
  if (config.proxySecret && config.proxySecret.length < 32)
    throw Error('PROXY_SECRET cần ít nhất 32 ký tự')
  if (
    [config.vapidPublicKey, config.vapidPrivateKey, config.vapidSubject].some(
      Boolean
    ) &&
    !(config.vapidPublicKey && config.vapidPrivateKey && config.vapidSubject)
  )
    throw Error(
      'VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY và VAPID_SUBJECT cần cấu hình cùng nhau'
    )
}

export function validateDatabaseConfig (config = env) {
  if (
    !config.databaseUrl &&
    config.production &&
    !config.allowSqliteProduction
  )
    throw Error(
      'Production cần DATABASE_URL PostgreSQL (hoặc cấu hình SQLite persistent có chủ đích).'
    )
}

export function getPublicContactUrl () {
  const value = env.publicContactUrl.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null
  } catch {
    return null
  }
}
