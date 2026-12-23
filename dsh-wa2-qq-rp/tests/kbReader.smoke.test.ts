import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cosineSimilarity, decodeFloat16Blob } from "../src/kb/float16.js";
import { KbReader } from "../src/kb/kbReader.js";

const SMOKE_KB_PATH = "../wa2-kb/cache/smoke_pilot.sqlite";

describe("KbReader Smoke & Read-Only Tests (smoke_pilot.sqlite)", () => {
  let kb: KbReader;

  beforeAll(() => {
    kb = new KbReader(SMOKE_KB_PATH);
  });

  afterAll(() => {
    kb.close();
  });

  it("loads smoke_pilot.sqlite read-only, unpacks float16 into Float32Array, and fails on missing file", () => {
    expect(() => new KbReader("../wa2-kb/cache/definitely_does_not_exist.sqlite")).toThrow();
    expect(kb.stats.sceneVectorsCount).toBe(30);
    expect(kb.stats.styleVectorsCount).toBe(21);
    expect(kb.stats.embeddingDim).toBe(1024);
    expect(kb.stats.loadTimeMs).toBeGreaterThanOrEqual(0);

    // IEEE 754 float16 exact bit check: 0x3c00 = 1.0, 0xc000 = -2.0, 0x3800 = 0.5
    const buf = new Uint8Array([0x00, 0x3c, 0x00, 0xc0, 0x00, 0x38]);
    const f32 = decodeFloat16Blob(buf);
    expect(f32[0]).toBeCloseTo(1.0, 5);
    expect(f32[1]).toBeCloseTo(-2.0, 5);
    expect(f32[2]).toBeCloseTo(0.5, 5);
  });

  it("performs float16->Float32Array cosine search with hard SQL pre-filter on L1_REALITY", () => {
    const targetId = "ic_0001_c01";
    const targetVec = kb.getSceneVector(targetId);
    expect(targetVec).not.toBeNull();
    expect(cosineSimilarity(targetVec!, targetVec!)).toBeCloseTo(1.0, 4);

    const hits = kb.searchRealityScenes([], targetVec, 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk_id).toBe(targetId);
    expect(hits[0].retrieval_mode).toBe("vector");
    for (const h of hits) {
      expect(h.layer).toBe("L1_REALITY");
      expect(["FIRSTHAND", "HEARD_LATER"]).toContain(h.setsuna_knowledge);
    }
  });

  it("degrades seamlessly to pure FTS5 when queryVec is null/empty", () => {
    const hits = kb.searchRealityScenes(["成田机场", "粉雪", "咖啡"], null, 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].retrieval_mode).toBe("fts_only");
    for (const h of hits) {
      expect(h.layer).toBe("L1_REALITY");
      expect(["FIRSTHAND", "HEARD_LATER"]).toContain(h.setsuna_knowledge);
    }
  });

  it("hard-clears zh_text and ja_text for intimate scenes in RP mode while preserving summary", () => {
    // 找一条 L1_REALITY + FIRSTHAND + intimate 的场景，用其自身向量召回验证
    const allOmni = kb.searchOmniscientScenes(["雪菜"], null, 30, true);
    const intimateOmni = allOmni.find(
      (s) => s.layer === "L1_REALITY" && s.setsuna_knowledge === "FIRSTHAND" && s.safety_level === "intimate",
    );
    expect(intimateOmni).toBeDefined();
    expect(intimateOmni!.zh_text.length).toBeGreaterThan(0);

    const vec = kb.getSceneVector(intimateOmni!.chunk_id);
    const rpHits = kb.searchRealityScenes([], vec, 3);
    const intimateRp = rpHits.find((s) => s.chunk_id === intimateOmni!.chunk_id);
    expect(intimateRp).toBeDefined();
    expect(intimateRp!.safety_level).toBe("intimate");
    expect(intimateRp!.summary.length).toBeGreaterThan(0);
    expect(intimateRp!.zh_text).toBe("");
    expect(intimateRp!.ja_text).toBe("");
  });

  it("hard-filters searchNightmareScenes to L2_NIGHTMARE only", () => {
    const hits = kb.searchNightmareScenes(["雪菜", "春希", "和纱"], null, 5);
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h.layer).toBe("L2_NIGHTMARE");
    }
  });

  it("strips out_of_universe and lyrics_ja in RP song search, and opens L1+L3 in omniscient mode", () => {
    const rpSongs = kb.searchSongs("无法传达的爱恋", false);
    expect(rpSongs.length).toBeGreaterThan(0);
    for (const song of rpSongs) {
      expect(song.layer).toBe("L1_REALITY");
      expect("out_of_universe" in song).toBe(false);
      expect("lyrics_ja" in song).toBe(false);
      expect(song.lyrics_zh.length).toBeGreaterThan(0);
    }

    const omniSongs = kb.searchSongs("无法传达的爱恋", true);
    expect(omniSongs.length).toBeGreaterThan(0);
    expect(omniSongs[0].lyrics_ja.length).toBeGreaterThan(0);
    expect(Object.keys(omniSongs[0].out_of_universe).length).toBeGreaterThan(0);
  });

  it("scans lorebook with 1-hop bounded recursion and stops on prevent_further_recursion", () => {
    // 命中 lb_char_setsuna (prevent_further_recursion=0)，其正文提及峰城/北原春希/冬马和纱等，会触发 hop 1 递归
    const hits = kb.scanLorebook(["雪菜今天去了哪里"], ["L1_REALITY"], 1, 2000);
    expect(hits.some((e) => e.entry_id === "lb_char_setsuna" && e.matched_hop === 0)).toBe(true);
    expect(hits.some((e) => e.matched_hop === 1)).toBe(true);

    // maxHops=0 时不应出现 hop 1 条目
    const noHop = kb.scanLorebook(["雪菜今天去了哪里"], ["L1_REALITY"], 0, 2000);
    expect(noHop.every((e) => e.matched_hop === 0)).toBe(true);
  });

  it("samples sanitized style_lines without raw setsuna_reply field and supports getNeighbors", () => {
    const lines = kb.sampleStyleLines("隐忍", null, 3);
    expect(lines).toHaveLength(3);
    expect(lines[0].emotion_tone).toBe("隐忍");
    for (const l of lines) {
      expect(l.setsuna_reply_sanitized.length).toBeGreaterThan(0);
      expect("setsuna_reply" in l).toBe(false);
    }

    const neighbors = kb.getNeighbors("ic_0001_c01", true);
    expect(neighbors.current?.chunk_id).toBe("ic_0001_c01");
  });
});
