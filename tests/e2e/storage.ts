import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import pg from "pg";
import { E2E_BUCKET, E2E_DATABASE_URL } from "./fixtures.ts";

/** A client for the local MinIO that `npm run services:up` starts. */
export function s3Client() {
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
    region: process.env.S3_REGION ?? "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "roadcase",
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "roadcase-dev-secret",
    },
  });
}

export async function putTestObject(key: string, body: string) {
  await s3Client().send(new PutObjectCommand({ Bucket: E2E_BUCKET, Key: key, Body: body }));
}

export async function objectExists(key: string): Promise<boolean> {
  try {
    await s3Client().send(new HeadObjectCommand({ Bucket: E2E_BUCKET, Key: key }));
    return true;
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
      return false;
    }
    throw error;
  }
}

/** Reads rows from the e2e database, for facts the app doesn't show. */
export async function queryRows<Row extends pg.QueryResultRow>(sql: string, values: string[] = []) {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    await client.end();
  }
}
