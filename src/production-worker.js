import { WorkerEntrypoint } from "cloudflare:workers";
import { bradAllowanceSpending } from "./personal-allowance.js";

export { default } from "./worker.js";

export class BradAllowance extends WorkerEntrypoint {
  async spending(cycleStart) {
    return bradAllowanceSpending(this.env.DB, cycleStart);
  }
}
