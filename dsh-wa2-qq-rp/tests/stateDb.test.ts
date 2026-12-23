import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EXPECTED_STATE_TABLES, StateDb } from "../src/db/stateDb.js";

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wa2-state-test-"));
  tempDirs.push(dir);
  return path.join(dir, "wa2_state.sqlite");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("StateDb (wa2_state.sqlite)", () => {
  it("creates all 12 required tables with WAL mode and foreign_keys enabled", () => {
    const dbPath = createTempDbPath();
    const db = new StateDb(dbPath);
    try {
      const tables = db.listTables();
      for (const expected of EXPECTED_STATE_TABLES) {
        expect(tables).toContain(expected);
      }
      expect(String(db.getPragma("journal_mode")).toLowerCase()).toBe("wal");
      expect(Number(db.getPragma("foreign_keys"))).toBe(1);
    } finally {
      db.close();
    }
  });

  it("supports qa_turns 15-minute expiry pruning and kv/cache CRUD", () => {
    const db = new StateDb(":memory:");
    try {
      const baseMs = Date.parse("2026-12-13T10:00:00.000Z");
      db.insertQaTurn("owner", "user", "20分钟前的提问", new Date(baseMs - 20 * 60_000).toISOString());
      db.insertQaTurn("owner", "user", "5分钟前的提问", new Date(baseMs - 5 * 60_000).toISOString());

      const pruned = db.pruneExpiredQaTurns(baseMs, 15 * 60_000);
      expect(pruned).toBe(1);

      const remaining = db.getQaTurns("owner");
      expect(remaining).toHaveLength(1);
      expect(remaining[0].content).toBe("5分钟前的提问");

      db.setImageCaption("abc123", "一只趴在雪地里的橘猫");
      expect(db.getImageCaption("abc123")?.caption).toBe("一只趴在雪地里的橘猫");

      db.setKv("active_agy_session_id", "sess_001");
      expect(db.getKv("active_agy_session_id")).toBe("sess_001");
    } finally {
      db.close();
    }
  });
});
