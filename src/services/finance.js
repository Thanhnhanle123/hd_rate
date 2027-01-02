import { fail } from '../lib/http.js'

export function createFinanceService ({
  ageMonths,
  calculate,
  documents,
  getConfigValue,
  getPackages,
  installmentSuggestions,
  packageAvailable,
  packageRequiresInsurance,
  packageSupportsInsurance
}) {
  return {
    async packages () {
      return Object.entries(await getPackages())
        .filter(([, ratePackage]) => packageAvailable(ratePackage))
        .map(([id, ratePackage]) => ({
          id,
          label: ratePackage.label,
          insured: packageRequiresInsurance(ratePackage),
          insuranceAllowed: packageSupportsInsurance(ratePackage)
        }))
    },

    async calculate (body) {
      try {
        return calculate(body, await getPackages())
      } catch (error) {
        throw fail(400, error.message)
      }
    },

    async suggestions (body) {
      try {
        return installmentSuggestions(body, await getPackages())
      } catch (error) {
        throw fail(400, error.message)
      }
    },

    age (dateOfBirth) {
      try {
        return { months: ageMonths(dateOfBirth) }
      } catch (error) {
        throw fail(400, error.message)
      }
    },

    async documents (body) {
      try {
        return documents(
          body.loan,
          body.dp,
          body.vehicleType,
          await getConfigValue('documents')
        )
      } catch (error) {
        throw fail(400, error.message)
      }
    }
  }
}
