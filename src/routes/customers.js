import express from 'express'

export function createCustomerRouter ({ controller, feature }) {
  const router = express.Router()

  router.get('/customers', feature('crm'), controller.list)
  router.post('/customers', feature('crm'), controller.create)
  router.get('/customers/:id', feature('crm'), controller.get)
  router.patch('/customers/:id', feature('crm'), controller.update)
  router.delete('/customers/:id', feature('crm'), controller.remove)
  router.get('/dashboard', feature('crm'), controller.dashboard)
  router.get('/targets/:month', feature('targets'), controller.getTarget)
  router.put('/targets/:month', feature('targets'), controller.saveTarget)

  return router
}
