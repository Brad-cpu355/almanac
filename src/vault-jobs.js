import { ingestVault, VaultProcessingError } from "./vault-ai.js";

export const vaultId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const maxAttempts = 3;
// Cloudflare limits a queue invocation to 15 minutes. Keep the claim beyond that limit.
const leaseMs = 20 * 60_000;
const stalled = "Processing stopped before it could finish.";

export function vaultJobsAvailable(env) {
  return Boolean(env.VAULT_QUEUE && env.VAULT_FILES && env.DB && env.AI && env.VAULT_INDEX);
}

export async function enqueueVault(env, id) {
  const eligible = await env.DB.prepare("SELECT id FROM vault_documents WHERE id=? AND ai_processing_enabled=1 AND status='pending'").bind(id).first();
  if (!eligible) return;
  try {
    await env.VAULT_QUEUE.send({ id });
  } catch {
    console.warn("Vault queue dispatch failed; scheduled recovery will retry");
    await env.DB.prepare(
      "UPDATE vault_documents SET processing_error=? WHERE id=? AND status='pending'"
    ).bind("Queue unavailable. Waiting for automatic resubmission.", id).run();
  }
}

export async function recoverVaultJobs(env) {
  if (!vaultJobsAvailable(env)) throw new Error("Vault processing bindings are missing");
  const now = Date.now();
  await env.DB.prepare(`
    UPDATE vault_documents
    SET status=CASE WHEN processing_attempts >= ? THEN 'failed' ELSE 'pending' END,
        processing_token=NULL, processing_due_at=0, processing_error=?
    WHERE ai_processing_enabled=1 AND status='processing' AND processing_due_at <= ?
  `).bind(maxAttempts, stalled, now).run();
  const { results } = await env.DB.prepare(`
    SELECT id FROM vault_documents WHERE ai_processing_enabled=1 AND status='pending' AND processing_due_at <= ?
    ORDER BY processing_due_at, created_at LIMIT 50
  `).bind(now).all();
  if (results.length) await env.VAULT_QUEUE.sendBatch(results.map(({ id }) => ({ body: { id } })));
}

async function processVaultJob(env, id) {
  const now = Date.now();
  const token = crypto.randomUUID();
  const doc = await env.DB.prepare(`
    UPDATE vault_documents SET status='processing', processing_token=?,
      processing_attempts=processing_attempts+1, processing_error=NULL, processing_due_at=?
    WHERE id=? AND ai_processing_enabled=1 AND status='pending' AND processing_due_at <= ? AND processing_attempts < ?
    RETURNING *
  `).bind(token, now + leaseMs, id, now, maxAttempts).first();
  if (!doc) return;

  try {
    await ingestVault(env, doc);
  } catch (error) {
    const known = error instanceof VaultProcessingError;
    const retry = (!known || error.retryable) && doc.processing_attempts < maxAttempts;
    const message = known ? error.message : "Processing could not finish. Please try again.";
    console.warn("Vault processing failed", known ? error.stage : "unknown", doc.processing_attempts);
    await env.DB.prepare(`
      UPDATE vault_documents SET status=?, processing_error=?, processing_due_at=?, processing_token=NULL
      WHERE id=? AND status='processing' AND processing_token=?
    `).bind(retry ? "pending" : "failed", message,
      retry ? Date.now() + 60_000 * 4 ** (doc.processing_attempts - 1) : 0, id, token).run();
  }
}

export async function consumeVaultJobs(batch, env) {
  if (!vaultJobsAvailable(env)) throw new Error("Vault processing bindings are missing");
  for (const message of batch.messages) {
    const id = message.body?.id;
    try {
      if (typeof id === "string" && vaultId.test(id)) await processVaultJob(env, id);
      message.ack();
    } catch {
      console.warn("Vault queue job state could not be saved");
      message.retry({ delaySeconds: 30 });
    }
  }
}
