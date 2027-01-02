import assert from 'node:assert/strict'
import test from 'node:test'
import { installmentSuggestions } from '../src/services/finance-calculator.js'

const config = {
  standard: {
    rate: 1,
    fee: 0,
    entries: [{ tenor: 12 }, { tenor: 24 }]
  }
}

test('rounds suggested down payments up to the next 100,000', () => {
  const suggestions = installmentSuggestions(
    { price: 209_120_000, packageId: 'standard' },
    config
  )
  assert.equal(suggestions.find(item => item.percent === 5).down, 10_500_000)

  const secondPrice = installmentSuggestions(
    { price: 142_210_000, packageId: 'standard' },
    config
  )
  assert.equal(secondPrice.find(item => item.percent === 10).down, 14_300_000)
})

test('includes the current custom down payment in suggestions', () => {
  const suggestions = installmentSuggestions(
    { price: 142_210_000, down: 12_300_000, packageId: 'standard' },
    config
  )
  const current = suggestions.find(item => item.current)

  assert.equal(current.down, 12_300_000)
  assert.equal(current.percent, Number((12_300_000 / 142_210_000 * 100).toFixed(6)))
  assert.equal(current.loan, 129_910_000)
})
