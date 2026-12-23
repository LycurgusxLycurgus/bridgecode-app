import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";

import { checkMigrations } from "../persistence/Migrations.ts";

const COPY_FOLDER = "before-update";

/**
 * Leaves a complete copy of the database next to it before an update changes it, because an earlier
 * app is not made for the changed one. Only the latest copy is kept. Migrations run in one transaction,
 * so a failed update leaves the version the copy has. Without a copy the update does not start.
 */
export const copyDatabaseBeforeUpdate = Effect.fn("bridgecode.copyDatabaseBeforeUpdate")(function* (
  dbPath: string,
) {
  const { latest } = yield* checkMigrations();
  if (latest === 0) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const folder = path.join(path.dirname(dbPath), COPY_FOLDER);
  const name = `${path.basename(dbPath, ".sqlite")}-${latest}.sqlite`;
  const partial = path.join(folder, `${name}.partial`);
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.remove(partial, { force: true });
    yield* sql`VACUUM INTO ${partial}`;
    yield* fs.rename(partial, path.join(folder, name));
    for (const entry of yield* fs.readDirectory(folder))
      if (entry !== name) yield* fs.remove(path.join(folder, entry), { force: true });
  }).pipe(
    Effect.mapError(
      (cause) =>
        new SqlError.SqlError({
          reason: new SqlError.UnknownError({
            cause,
            operation: "copy",
            message: `Bridgecode could not copy its database to ${folder} before updating it, so nothing was changed. Free some disk space, or make that folder writable, then start Bridgecode again.`,
          }),
        }),
    ),
  );
});
