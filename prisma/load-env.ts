/**
 * Loads `.env` into `process.env` with Node's built-in loader. A missing file
 * is fine (CI and hosting set real environment variables); any other failure,
 * such as an unreadable file, is thrown instead of being ignored.
 */
export function loadEnvFileIfPresent(path = ".env") {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}
