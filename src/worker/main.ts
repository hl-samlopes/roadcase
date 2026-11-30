/**
 * Background worker: processes queued jobs (email, ticket notifications,
 * Slack, signed contract PDFs and stored-file clean-up) on the app's database. Run with `npm run worker` next to the
 * web app; any number of workers can run at once.
 */
import { generateContractPdf } from "@/lib/contracts/pdf-job";
import { sendEmail } from "@/lib/email/send";
import { createBoss, ensureQueues } from "@/lib/jobs/boss";
import { safeErrorMessage } from "@/lib/jobs/errors";
import { pruneOldJobRecords } from "@/lib/jobs/prune";
import { remindOverdueCheckouts } from "@/lib/checkouts/overdue-job";
import type { QueueName } from "@/lib/jobs/queues";
import { runJob, type JobHandler } from "@/lib/jobs/run";
import { fanOutTicketNotice, postSlackJob } from "@/lib/notifications/jobs";
import { fanOutRequestNotice } from "@/lib/portal/notify";
import { fanOutBandNotice } from "@/lib/band/notify";
import { generateInputListPdf } from "@/lib/band/pdf-job";
import { reapObject } from "@/lib/storage-cleanup";

const handlers: { [Q in QueueName]?: JobHandler<Q> } = {
  "email.send": (data) => sendEmail(data),
  "ticket.notify": (data) => fanOutTicketNotice(data),
  "slack.post": (data) => postSlackJob(data),
  "contract.pdf": (data) => generateContractPdf(data),
  "request.notify": (data) => fanOutRequestNotice(data),
  "band.notify": (data) => fanOutBandNotice(data),
  "inputlist.pdf": (data) => generateInputListPdf(data),
  "storage.reap": (data) => reapObject(data),
};

// e2e tests check retries and the failure log with a job that fails on purpose.
if (process.env.JOBS_TEST_QUEUE === "1") {
  handlers["test.flaky"] = async (data, job) => {
    if (job.retryCount < data.failAttempts) {
      throw new Error(`Test job failed attempt ${job.retryCount + 1} on purpose`);
    }
  };
}

const boss = createBoss({ supervise: true });
await boss.start();
await ensureQueues(boss);

/**
 * Email comes in bursts (a ticket or request fans out to several people), so
 * up to four send at once; each is keyed, so running side by side is safe.
 * Other queues take one job at a time. Every queue checks for work each second.
 */
const concurrency: { [Q in QueueName]?: number } = { "email.send": 4 };

for (const [queue, handler] of Object.entries(handlers) as [QueueName, JobHandler<QueueName>][]) {
  const options = {
    includeMetadata: true,
    pollingIntervalSeconds: 1,
    localConcurrency: concurrency[queue] ?? 1,
  } as const;
  await boss.work(queue, options, async ([job]) => {
    const result = (await runJob(queue, job, handler)) as { skipped?: string | null } | undefined;
    // Skips (for example a recipient who lost access) are normal, not failures.
    const note = result?.skipped ? `skipped: ${result.skipped}` : "done";
    console.log(`[worker] ${queue} job ${job.id} ${note}`);
  });
}
console.log(`[worker] Ready: ${Object.keys(handlers).join(", ")}`);

// Old failure-log and sent-email rows: at start, then daily.
async function prune() {
  try {
    const removed = await pruneOldJobRecords();
    if (removed.failures || removed.emails) {
      console.log(`[worker] Pruned ${removed.failures} failures and ${removed.emails} sent emails`);
    }
  } catch (error) {
    console.error(`[worker] Prune failed: ${safeErrorMessage(error)}`);
  }
}
void prune();
const pruneTimer = setInterval(() => void prune(), 24 * 60 * 60 * 1000);
pruneTimer.unref();

// Overdue check-out reminders: at start, then hourly (each is sent once a day at most).
async function remindOverdue() {
  try {
    const queued = await remindOverdueCheckouts();
    if (queued) console.log(`[worker] Queued ${queued} overdue reminder${queued === 1 ? "" : "s"}`);
  } catch (error) {
    console.error(`[worker] Overdue scan failed: ${safeErrorMessage(error)}`);
  }
}
void remindOverdue();
const overdueTimer = setInterval(() => void remindOverdue(), 60 * 60 * 1000);
overdueTimer.unref();

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[worker] ${signal}: finishing active jobs`);
  try {
    await boss.stop({ graceful: true, timeout: 20_000 });
  } catch (error) {
    console.error(`[worker] Stop failed: ${safeErrorMessage(error)}`);
  }
  process.exit(0);
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
