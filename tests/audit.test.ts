import { describe, expect, it } from "vitest";
import { AuditChain, type AuditEntry, GENESIS_HASH, sha256Hex, verifyChain } from "../src/audit/index.js";

describe("sha256Hex", () => {
  it("matches the known digest of a string", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("AuditChain", () => {
  it("seals entries into a verifiable hash chain", async () => {
    const chain = new AuditChain();
    const first = await chain.append({ kind: "run", topology: "single" });
    const second = await chain.append(
      { kind: "run", topology: "pipeline" },
      { timestamp: "2026-06-29T00:00:00Z" },
    );
    expect(first.index).toBe(0);
    expect(first.previousHash).toBe(GENESIS_HASH);
    expect(second.previousHash).toBe(first.hash);
    expect(second.timestamp).toBe("2026-06-29T00:00:00Z");
    expect(chain.length).toBe(2);
    expect(await verifyChain(chain.toArray())).toEqual({ valid: true });
  });

  it("detects a tampered payload", async () => {
    const chain = new AuditChain();
    await chain.append({ topology: "single" });
    await chain.append({ topology: "pipeline" });
    const entries = chain.toArray();
    const tampered = entries.map((entry, i) =>
      i === 1 ? ({ ...entry, payload: { topology: "parallel" } } as AuditEntry) : entry,
    );
    expect(await verifyChain(tampered)).toEqual({ valid: false, brokenAt: 1 });
  });

  it("detects a broken link", async () => {
    const chain = new AuditChain();
    await chain.append({ a: 1 });
    await chain.append({ a: 2 });
    const entries = chain.toArray();
    const broken = entries.map((entry, i) =>
      i === 1 ? ({ ...entry, previousHash: GENESIS_HASH } as AuditEntry) : entry,
    );
    expect(await verifyChain(broken)).toEqual({ valid: false, brokenAt: 1 });
  });

  it("verifies an empty chain as valid", async () => {
    expect(await verifyChain([])).toEqual({ valid: true });
  });
});
