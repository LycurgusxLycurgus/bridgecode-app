// oxlint-disable effecttsgo/node-builtin-import -- The test inspects real files on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";

import { BUILD_MIGRATION_HEAD, runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { copyDatabaseBeforeUpdate } from "./databaseCopy.ts";

const BEFORE = 119;
const STOPPED = 150;

/** Runs `body` on a new database that an earlier app left at version BEFORE. */
const withEarlierDatabase = <A, E>(
  body: (dbPath: string, copies: () => string[]) => Effect.Effect<A, E, NodeServices.NodeServices>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bridgecode-copy-"))),
    (directory) => {
      const dbPath = NodePath.join(directory, "statev2.sqlite");
      const copies = () =>
        NodeFS.readdirSync(NodePath.join(directory, "before-update")).filter((name) =>
          name.endsWith(".sqlite"),
        );
      return at(dbPath, runMigrations({ toMigrationInclusive: BEFORE })).pipe(
        Effect.andThen(body(dbPath, copies)),
      );
    },
    (directory) =>
      Effect.sync(() => NodeFS.rmSync(directory, { recursive: true, force: true, maxRetries: 5 })),
  );

const at = <A, E, R>(dbPath: string, work: Effect.Effect<A, E, R>) =>
  work.pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath })), Effect.scoped);
const open = (dbPath: string) =>
  Effect.void.pipe(Effect.provide(SqlitePersistence.layerFromPath(dbPath)), Effect.scoped);
/** What an app closed in the middle of its upgrade leaves: each migration is saved on its own. */
const stopHalfway = (dbPath: string) =>
  at(
    dbPath,
    copyDatabaseBeforeUpdate(dbPath).pipe(
      Effect.andThen(runMigrations({ toMigrationInclusive: STOPPED })),
    ),
  );

it.layer(NodeServices.layer)("the copy after an interrupted update", (it) => {
  it.effect(
    "RT5 an update that stops halfway and goes on later keeps the copy from before it",
    () =>
      withEarlierDatabase((dbPath, copies) =>
        Effect.gen(function* () {
          yield* stopHalfway(dbPath);
          yield* open(dbPath);
          assert.deepStrictEqual(copies(), [`statev2-${BEFORE}.sqlite`]);
        }),
      ),
  );

  it.effect("RT5 the next update after a finished one copies the database again", () =>
    withEarlierDatabase((dbPath, copies) =>
      Effect.gen(function* () {
        yield* stopHalfway(dbPath);
        // As if the app that stopped there had been made for that version, so its update was finished.
        const folder = NodePath.join(NodePath.dirname(dbPath), "before-update");
        NodeFS.writeFileSync(NodePath.join(folder, "updating-to"), String(STOPPED));
        yield* open(dbPath);
        assert.deepStrictEqual(copies(), [`statev2-${STOPPED}.sqlite`]);
        const target = NodeFS.readFileSync(NodePath.join(folder, "updating-to"), "utf8");
        assert.strictEqual(target, String(BUILD_MIGRATION_HEAD));
      }),
    ),
  );

  it.effect(
    "RT5 someone who went back and updates again gets a new copy of what they have now",
    () =>
      withEarlierDatabase((dbPath, copies) =>
        Effect.gen(function* () {
          const copy = NodePath.join(
            NodePath.dirname(dbPath),
            "before-update",
            `statev2-${BEFORE}.sqlite`,
          );
          yield* stopHalfway(dbPath);
          for (const end of ["-wal", "-shm"]) NodeFS.rmSync(`${dbPath}${end}`, { force: true });
          NodeFS.copyFileSync(copy, dbPath);
          NodeFS.writeFileSync(copy, "older");
          yield* open(dbPath);
          assert.deepStrictEqual(copies(), [`statev2-${BEFORE}.sqlite`]);
          assert.isAbove(NodeFS.statSync(copy).size, 1000);
        }),
      ),
  );
});
