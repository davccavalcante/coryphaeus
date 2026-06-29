// A tamper-evident audit trail for orchestration runs. Each entry hashes its canonical JSON together with the
// previous entry's hash, so any later edit breaks every link after it. It uses the Web Crypto API rather than
// node:crypto, keeping the surface node-free for edge runtimes and the browser. This is the compliance evidence
// that records which agents were composed, in what arrangement, at what cost, and that the record was not altered.

import { canonicalize } from "../canonical.js";

/** The hash that precedes the first entry of a chain. */
export const GENESIS_HASH = "0".repeat(64);

/** Compute the lowercase hexadecimal SHA-256 digest of a string via the Web Crypto API. */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** One sealed record in an audit chain. */
export interface AuditEntry {
  readonly index: number;
  readonly timestamp?: string;
  readonly payload: unknown;
  readonly previousHash: string;
  readonly hash: string;
}

/** Metadata a caller may attach when appending. */
export interface AuditMeta {
  readonly timestamp?: string;
}

function recordOf(
  index: number,
  payload: unknown,
  previousHash: string,
  timestamp: string | undefined,
): Record<string, unknown> {
  return timestamp !== undefined
    ? { index, timestamp, payload, previousHash }
    : { index, payload, previousHash };
}

/** An append-only, hash-chained log of orchestration decisions. */
export class AuditChain {
  private readonly entries: AuditEntry[] = [];

  /** Append a payload, sealing it against the previous entry's hash. */
  async append(payload: unknown, meta: AuditMeta = {}): Promise<AuditEntry> {
    const index = this.entries.length;
    const previousHash = index === 0 ? GENESIS_HASH : (this.entries[index - 1] as AuditEntry).hash;
    const record = recordOf(index, payload, previousHash, meta.timestamp);
    const hash = await sha256Hex(canonicalize(record));
    const entry: AuditEntry =
      meta.timestamp !== undefined
        ? { index, timestamp: meta.timestamp, payload, previousHash, hash }
        : { index, payload, previousHash, hash };
    this.entries.push(entry);
    return entry;
  }

  /** A copy of the chain's entries in order. */
  toArray(): AuditEntry[] {
    return [...this.entries];
  }

  /** Number of entries in the chain. */
  get length(): number {
    return this.entries.length;
  }
}

/** The result of verifying an audit chain. */
export interface ChainVerification {
  readonly valid: boolean;
  /** Index of the first broken entry, present when the chain is invalid. */
  readonly brokenAt?: number;
}

/**
 * Verify that an audit chain is intact: every entry's index is sequential, every link points at the prior
 * hash, and every hash recomputes from the entry's canonical content. Returns the index of the first tampered
 * or broken entry when invalid.
 */
export async function verifyChain(entries: readonly AuditEntry[]): Promise<ChainVerification> {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i] as AuditEntry;
    const expectedPrevious = i === 0 ? GENESIS_HASH : (entries[i - 1] as AuditEntry).hash;
    if (entry.index !== i || entry.previousHash !== expectedPrevious) {
      return { valid: false, brokenAt: i };
    }
    const record = recordOf(entry.index, entry.payload, entry.previousHash, entry.timestamp);
    const recomputed = await sha256Hex(canonicalize(record));
    if (recomputed !== entry.hash) {
      return { valid: false, brokenAt: i };
    }
  }
  return { valid: true };
}
