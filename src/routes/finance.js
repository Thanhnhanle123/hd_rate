import express from 'express'

export function createFinanceRouter ({ controller, feature }) {
  const router = express.Router()

  router.get('/packages', feature('finance'), controller.packages)
  router.post('/calculate', feature('finance'), controller.calculate)
  router.post('/suggestions', feature('finance'), controller.suggestions)
  router.post('/age', feature('finance'), controller.age)
  router.post('/documents', feature('documents'), controller.documents)

  return router
}
