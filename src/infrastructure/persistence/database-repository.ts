import { err, ok, type Result } from "@/shared/result";
import type { MigrationError } from "./legacy-migration";
import { parseCurrentDatabase } from "./migration-service";
import { DATABASE_STORAGE_KEY, type AppDatabase } from "./schema";
import type { KeyValueStorage } from "./storage";

export class AppDatabaseRepository {
  private lastLoadedRaw: string | null | undefined;

  constructor(private readonly storage: KeyValueStorage) {}

  async load(): Promise<Result<AppDatabase | null, MigrationError>> {
    try {
      const raw = await this.storage.get(DATABASE_STORAGE_KEY);
      const parsed = raw === null ? ok(null) : parseCurrentDatabase(raw);
      if (parsed.ok) this.lastLoadedRaw = raw;
      return parsed;
    } catch (error) {
      return storageFailure(error);
    }
  }

  async save(database: AppDatabase): Promise<Result<void, MigrationError>> {
    try {
      const serialized = JSON.stringify(database);
      // Compare-and-set is atomic in IndexedDB, preventing a stale tab from
      // replacing a newer full-database snapshot with its older in-memory copy.
      const expected = this.lastLoadedRaw === undefined
        ? await this.storage.get(DATABASE_STORAGE_KEY)
        : this.lastLoadedRaw;
      if (this.storage.compareAndSet) {
        const committed = await this.storage.compareAndSet(DATABASE_STORAGE_KEY, expected, serialized);
        if (!committed) {
          return err({
            code: "conflict",
            source: "conversations",
            message: "Database changed in another tab. Reload the latest project data before saving again.",
          });
        }
      } else {
        await this.storage.set(DATABASE_STORAGE_KEY, serialized);
      }
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const committed = await this.storage.get(DATABASE_STORAGE_KEY);
        const verified = committed === null ? null : parseCurrentDatabase(committed);
        if (committed === serialized && verified?.ok) {
          this.lastLoadedRaw = serialized;
          return ok(undefined);
        }
        await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
      }
      return err({
        code: "invalid-data",
        source: "conversations",
        message: "Database write verification failed",
      });
    } catch (error) {
      return storageFailure(error);
    }
  }

  async clear(): Promise<void> {
    await this.storage.remove(DATABASE_STORAGE_KEY);
    await this.storage.remove(`${DATABASE_STORAGE_KEY}:staging`);
    this.lastLoadedRaw = null;
  }
}

function storageFailure<T>(error: unknown): Result<T, MigrationError> {
  return err({
    code: "storage-error",
    source: "conversations",
    message: error instanceof Error ? error.message : "Storage operation failed",
  });
}
