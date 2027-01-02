import assert from 'node:assert/strict'
import express from 'express'
import { test } from 'node:test'
import { createNotificationController } from '../src/controllers/notifications.js'
import { createNotificationModel } from '../src/models/notifications.js'
import { createNotificationRouter } from '../src/routes/notifications.js'
import { createNotificationService } from '../src/services/notifications.js'

test('notification listing applies preferences across reminders and events', async t => {
  const model = createNotificationModel({
    one: async () => ({
      reminders: true,
      reminder_days: 1,
      account_events: false
    }),
    q: async sql => {
      if (sql.includes('admin.customers')) {
        return {
          rows: [
            {
              id: 3,
              name: 'Lan',
              followup_date: '2027-01-03',
              status: 'Đang tư vấn',
              read: false
            }
          ]
        }
      }
      return {
        rows: [
          {
            id: 9,
            kind: 'system',
            title: 'Thông tin',
            body: 'Nội dung',
            url: '/#notifications',
            created_at: '2027-01-02T10:00:00.000Z',
            read_at: null
          },
          {
            id: 10,
            kind: 'account',
            title: 'Tài khoản',
            body: 'Nội dung',
            url: '/#notifications',
            created_at: '2027-01-02T11:00:00.000Z',
            read_at: null
          }
        ]
      }
    }
  })
  const service = createNotificationService({
    model,
    pushConfigured: false,
    pushPublicKey: '',
    today: () => '2027-01-02'
  })
  const app = express()
  app.use(
    '/api',
    createNotificationRouter({
      controller: createNotificationController(service),
      feature: () => (req, res, next) => {
        req.user = { id: 7 }
        next()
      }
    })
  )
  const server = app.listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await new Promise(resolve => server.once('listening', resolve))

  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/notifications`
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), [
    {
      id: 3,
      name: 'Lan',
      followup_date: '2027-01-03',
      status: 'Đang tư vấn',
      read: false,
      type: 'followup',
      created_at: '2027-01-03T12:00:00.000Z'
    },
    {
      id: 9,
      kind: 'system',
      title: 'Thông tin',
      body: 'Nội dung',
      url: '/#notifications',
      created_at: '2027-01-02T10:00:00.000Z',
      read_at: null,
      type: 'system',
      read: false
    }
  ])
})
