import assert from 'node:assert/strict'
import express from 'express'
import { test } from 'node:test'
import { createCustomerController } from '../src/controllers/customers.js'
import { createCustomerModel } from '../src/models/customers.js'
import { createCustomerRouter } from '../src/routes/customers.js'
import { createCustomerService } from '../src/services/customers.js'

test('customer listing returns calculated installment fields', async t => {
  const app = express()
  const model = createCustomerModel({
    one: async () => ({ n: '1' }),
    q: async () => ({
      rows: [
        {
          id: 3,
          tenor: 12,
          payment_day: null,
          disbursed_date: null
        }
      ]
    })
  })
  const service = createCustomerService({
    model,
    bonusPeriodData: async () => ({}),
    notifyUser: async () => {},
    targetAchievementPercentages: () => ({}),
    token: () => 'test-token'
  })
  app.use(
    '/api',
    createCustomerRouter({
      controller: createCustomerController(service),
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
    `http://127.0.0.1:${server.address().port}/api/customers`
  )

  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    items: [
      {
        id: 3,
        tenor: 12,
        payment_day: null,
        disbursed_date: null,
        paid_periods: 0,
        remaining_periods: 12
      }
    ],
    total: 1,
    page: 1,
    size: 20
  })
})
