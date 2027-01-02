import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  validateDatabaseConfig,
  validateServerConfig
} from '../src/config/env.js'

test('server configuration rejects insecure production settings', () => {
  assert.throws(
    () =>
      validateServerConfig({
        production: true,
        appOrigin: 'http://example.com',
        proxySecret: '',
        vapidPublicKey: '',
        vapidPrivateKey: '',
        vapidSubject: ''
      }),
    /APP_ORIGIN/
  )
  assert.throws(
    () =>
      validateServerConfig({
        production: false,
        appOrigin: 'http://localhost',
        proxySecret: 'short',
        vapidPublicKey: '',
        vapidPrivateKey: '',
        vapidSubject: ''
      }),
    /PROXY_SECRET/
  )
})

test('production database requires PostgreSQL or explicit SQLite opt-in', () => {
  assert.throws(
    () =>
      validateDatabaseConfig({
        databaseUrl: '',
        production: true,
        allowSqliteProduction: false
      }),
    /DATABASE_URL/
  )
  assert.doesNotThrow(() =>
    validateDatabaseConfig({
      databaseUrl: '',
      production: true,
      allowSqliteProduction: true
    })
  )
})
