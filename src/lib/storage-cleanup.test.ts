import { describe, expect, it } from "vitest";
import { reapObject, type ReapDependencies } from "./storage-cleanup";

const organizationId = "11111111-1111-1111-1111-111111111111";
const payload = {
  organizationId,
  storageKey:
    "attachments/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.jpg",
  reference: "attachment",
} as const;

function dependencies(referenced: boolean) {
  const deleted: string[] = [];
  const fake: ReapDependencies = {
    isReferenced: async () => referenced,
    deleteObject: async (storageKey) => {
      deleted.push(storageKey);
    },
  };
  return { fake, deleted };
}

describe("reapObject", () => {
  it("deletes a file that no row points at", async () => {
    const { fake, deleted } = dependencies(false);

    const result = await reapObject(payload, fake);

    expect(result).toEqual({ skipped: null });
    expect(deleted).toEqual([payload.storageKey]);
  });

  // The delayed check after an upload runs even when the row was saved.
  it("keeps a file that a saved row still points at", async () => {
    const { fake, deleted } = dependencies(true);

    const result = await reapObject(payload, fake);

    expect(result).toEqual({ skipped: "file is still in use" });
    expect(deleted).toEqual([]);
  });

  it("refuses a key that belongs to another organization", async () => {
    const { fake, deleted } = dependencies(false);
    const otherOrganization = {
      ...payload,
      organizationId: "33333333-3333-3333-3333-333333333333",
    };

    await expect(reapObject(otherOrganization, fake)).rejects.toThrow(
      "doesn't belong to the organization",
    );
    expect(deleted).toEqual([]);
  });

  // A failed delete must reach pg-boss so the job is retried and logged.
  it("lets a storage failure through so the job retries", async () => {
    const failing: ReapDependencies = {
      isReferenced: async () => false,
      deleteObject: async () => {
        throw new Error("storage is unreachable");
      },
    };

    await expect(reapObject(payload, failing)).rejects.toThrow("storage is unreachable");
  });
});
