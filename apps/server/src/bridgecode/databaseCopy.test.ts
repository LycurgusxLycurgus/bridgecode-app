// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";

const versions = NodeFS.readdirSync(NodePath.join(import.meta.dirname, "../persistence/Migrations"))
  .filter((name) => /^\d+_.*(?<!\.test)\.ts$/u.test(name))
  .map((name) => Number.parseInt(name, 10));
const head = Math.max(...versions);
const earlier = Math.max(...versions.filter((id) => id < head));

interface Read {
  readonly file: string;
  readonly version: number;
  readonly projects: number;
}

/** Every database under the folder, by what it holds rather than by its name. */
const databasesIn = (directory: string): ReadonlyArray<Read> =>
  NodeFS.readdirSync(directory, { recursive: true, encoding: "utf8" })
    .map((name) => NodePath.join(directory, name))
    .filter((file) => file.endsWith(".sqlite"))
    .map((file) => {
      const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
      try {
        const one = (query: string) => Number(Object.values(db.prepare(query).get() ?? {})[0]);
        return {
          file,
          version: one("SELECT MAX(migration_id) FROM effect_sql_migrations"),
          projects: one("SELECT COUNT(*) FROM projection_projects WHERE project_id = 'kept'"),
        };
      } finally {
        db.close();
      }
    });

const withDatabaseAt = <A, E>(
  version: number,
  body: (directory: string, dbPath: string) => Effect.Effect<A, E, NodeServices.NodeServices>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-copy-"))),
    (directory) =>
      Effect.gen(function* () {
        const dbPath = NodePath.join(directory, "statev2.sqlite");
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* runMigrations({ toMigrationInclusive: version });
          yield* sql`INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
            VALUES ('kept', 'Kept', '/tmp/kept', '[]', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`;
        }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })), Effect.scoped);
        return yield* body(directory, dbPath);
      }),
    (directory) =>
      Effect.sync(() => NodeFS.rmSync(directory, { recursive: true, force: true, maxRetries: 5 })),
  );

const open = (dbPath: string) =>
  Effect.void.pipe(Effect.provide(SqlitePersistence.layerFromPath(dbPath)), Effect.scoped);

it.layer(NodeServices.layer)("the database before an update", (it) => {
  it.effect(
    "G26.C2 upgrading a database first leaves a complete copy of it at its earlier version",
    () =>
      withDatabaseAt(earlier, (directory, dbPath) =>
        Effect.gen(function* () {
          yield* open(dbPath);
          const found = databasesIn(directory);
          const live = found.filter(({ file }) => file === dbPath);
          const copies = found.filter(({ file }) => file !== dbPath);
          assert.deepStrictEqual(
            live.map(({ version, projects }) => [version, projects]),
            [[head, 1]],
          );
          assert.deepStrictEqual(
            copies.map(({ version, projects }) => [version, projects]),
            [[earlier, 1]],
          );
        }),
      ),
  );

  it.effect("G26.C2 a database already at this version is not copied", () =>
    withDatabaseAt(head, (directory, dbPath) =>
      Effect.gen(function* () {
        yield* open(dbPath);
        assert.strictEqual(databasesIn(directory).length, 1);
      }),
    ),
  );
});
