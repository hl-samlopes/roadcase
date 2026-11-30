import "server-only";
import type { Prisma } from "@/generated/prisma/client.ts";
import { db } from "@/lib/db";
import { enqueue } from "@/lib/jobs/boss";
import type { ObjectReference, ParsedPayload } from "@/lib/jobs/queues";
import { deleteObject } from "@/lib/storage";

/**
 * A file in storage and the row that points at it can't be saved together, so
 * either can outlive the other: a request can fail or crash between the upload
 * and the row, and a delete can fail after the row is gone. Instead of undoing
 * things inline, both cases queue one idempotent job that deletes the file
 * unless a row still points at it, and the worker retries it until it works.
 */

/**
 * How long the check after an upload waits. It must outlast the request that
 * saves the row, or the check could remove a file that is about to be saved.
 */
export const ORPHAN_CHECK_DELAY_SECONDS = 15 * 60;

/**
 * Call before uploading a file whose row is saved afterwards. If the row
 * never lands (an error, a crash, the database being down), the delayed check
 * finds nothing pointing at the file and removes it. Queued first, so a
 * failure to queue stops the upload instead of leaving a file nothing tracks.
 */
export async function guardUpload(
  organizationId: string,
  storageKey: string,
  reference: ObjectReference,
) {
  await enqueue(
    "storage.reap",
    { organizationId, storageKey, reference },
    { key: `upload:${storageKey}`, startAfterSeconds: ORPHAN_CHECK_DELAY_SECONDS },
  );
}

/**
 * Queues the removal of a file inside the transaction that deletes or replaces
 * its row, so the file goes only if the change is saved.
 */
export async function queueObjectDeletion(
  tx: Prisma.TransactionClient,
  organizationId: string,
  storageKey: string,
  reference: ObjectReference,
) {
  await enqueue(
    "storage.reap",
    { organizationId, storageKey, reference },
    { tx, key: `delete:${storageKey}` },
  );
}

type ObjectKey = Pick<ParsedPayload<"storage.reap">, "storageKey">;

const isReferenced: Record<ObjectReference, (key: ObjectKey) => Promise<boolean>> = {
  attachment: async ({ storageKey }) =>
    (await db.attachment.findUnique({ where: { storageKey }, select: { id: true } })) !== null,
  contractSignature: async ({ storageKey }) =>
    (await db.contractSignature.findFirst({
      where: { imageKey: storageKey },
      select: { id: true },
    })) !== null,
  branding: async ({ storageKey }) =>
    (await db.organizationBranding.findFirst({
      where: {
        OR: [
          { logoLightKey: storageKey },
          { logoDarkKey: storageKey },
          { faviconKey: storageKey },
          { appBackgroundKey: storageKey },
          { signInBackgroundKey: storageKey },
        ],
      },
      select: { organizationId: true },
    })) !== null,
};

export interface ReapDependencies {
  isReferenced(payload: ParsedPayload<"storage.reap">): Promise<boolean>;
  deleteObject(storageKey: string): Promise<void>;
}

const defaultDependencies: ReapDependencies = {
  isReferenced: (payload) => isReferenced[payload.reference](payload),
  deleteObject,
};

/** Storage keys are `<area>/<organizationId>/<file>`. */
function keyBelongsToOrganization(storageKey: string, organizationId: string) {
  return storageKey.split("/")[1] === organizationId;
}

/** Worker handler for the `storage.reap` queue. */
export async function reapObject(
  payload: ParsedPayload<"storage.reap">,
  dependencies: ReapDependencies = defaultDependencies,
) {
  if (!keyBelongsToOrganization(payload.storageKey, payload.organizationId)) {
    throw new Error(`Storage key ${payload.storageKey} doesn't belong to the organization`);
  }
  if (await dependencies.isReferenced(payload)) return { skipped: "file is still in use" };
  await dependencies.deleteObject(payload.storageKey);
  return { skipped: null };
}
