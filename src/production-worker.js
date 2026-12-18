import { WorkerEntrypoint } from "cloudflare:workers";
import { bradAllowanceSpending, householdSpending, plannerTransactions } from "./personal-allowance.js";

export { default } from "./worker.js";

export class BradAllowance extends WorkerEntrypoint {
  async spending(cycleStart,accountBudget) {
    return bradAllowanceSpending(this.env.DB, cycleStart,accountBudget);
  }
  async householdSpending(cycleStart, accountBudgets) {
    return householdSpending(this.env.DB, cycleStart, accountBudgets);
  }
  async transactions(input) {
    return plannerTransactions(this.env, input);
  }
}
