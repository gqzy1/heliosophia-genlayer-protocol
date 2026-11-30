/**
 * Dossier values come ONLY from a FINALIZED `get_discovery` readback.
 *
 * This module is the single place where a displayed or exported verdict, ECI,
 * digest, telemetry hash, status or allocation is derived. It takes the raw
 * readback JSON string (plus the FINALIZED transaction that produced it) and
 * nothing else: no static discovery data, no local simulation state, no
 * locally computed payout. Anything that cannot be read from the readback is
 * reported as unconfirmed by the caller, never filled in from a fallback.
 *
 * Verdicts are exhaustive. PARTIAL_CONVERGENCE is a distinct outcome: the ECI
 * is unchanged, nothing is unlocked by that verdict, and the dossier must
 * never present it as a success.
 */

export type ReadbackVerdict =
  | 'BASELINE_INDEXED'
  | 'REPLICATED_WITHIN_TOLERANCE'
  | 'PARTIAL_CONVERGENCE'
  | 'REPLICATION_REFUTED';

export interface ReadbackRecord {
  id: string;
  title: string;
  preprint_url: string;
  preprint_sha256: string;
  novelty_tier?: string;
  epistemic_confidence_bps: number;
  royalty_pool_usdc: number;
  replicator_share_bps: number;
  status: string;
  replication_count: number;
  author_royalty_released: number;
  replicator_royalty_released: number;
  last_verdict: ReadbackVerdict;
  last_audit_conclusion?: string;
  last_telemetry_sha256?: string;
}

const STATUS_BY_VERDICT = new Map<ReadbackVerdict, string>([
  ['BASELINE_INDEXED', 'OPEN_FOR_REPLICATION'],
  ['REPLICATED_WITHIN_TOLERANCE', 'REPLICATED_VERIFIED'],
  ['PARTIAL_CONVERGENCE', 'CONTESTED_VARIANCE'],
  ['REPLICATION_REFUTED', 'REFUTED_SLASHED'],
]);

function isIntegerInRange(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** Parse a `get_discovery` readback JSON string. Returns null when there is no readback yet. Throws on malformed or incomplete readback. */
export function parseReadback(readbackJson: string | null | undefined): ReadbackRecord | null {
  if (!readbackJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readbackJson);
  } catch {
    throw new Error('Readback is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('Readback is not a discovery record.');
  const record = parsed as Partial<ReadbackRecord>;
  if (typeof record.id !== 'string' || !record.id) throw new Error('Readback has no discovery id.');
  if (typeof record.preprint_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.preprint_sha256)) {
    throw new Error('Readback has no valid preprint SHA-256 digest.');
  }
  if (!isIntegerInRange(record.epistemic_confidence_bps, 0, 10000)) {
    throw new Error('Readback has no valid epistemic confidence (ECI) value.');
  }
  const verdict = record.last_verdict;
  const expectedStatus = verdict && STATUS_BY_VERDICT.get(verdict);
  if (!expectedStatus) {
    throw new Error(`Readback has an unknown verdict: ${String(verdict)}.`);
  }
  if (record.status !== expectedStatus) {
    throw new Error('Readback status does not match the verdict.');
  }

  const baseline = verdict === 'BASELINE_INDEXED';
  const telemetry = record.last_telemetry_sha256;
  if (baseline ? telemetry !== undefined : typeof telemetry !== 'string' || !/^[0-9a-f]{64}$/.test(telemetry)) {
    throw new Error('Readback has an invalid telemetry SHA-256 digest for the verdict.');
  }

  const { replication_count: count, royalty_pool_usdc: pool, replicator_share_bps: share,
    author_royalty_released: author, replicator_royalty_released: replicator } = record;
  if (typeof record.title !== 'string' || typeof record.preprint_url !== 'string' ||
      !isIntegerInRange(count, baseline ? 0 : 1, baseline ? 0 : Number.MAX_SAFE_INTEGER) ||
      !isIntegerInRange(pool, 1, 1_000_000_000_000) || !isIntegerInRange(share, 500, 5000)) {
    throw new Error('Readback has invalid discovery metadata.');
  }
  if (!isIntegerInRange(author, 0, pool) || !isIntegerInRange(replicator, 0, pool)) {
    throw new Error('Readback has invalid royalty release values.');
  }
  // The deployed contract allocates the entire pool on the first success.
  // Later partial or refuted results preserve that cumulative split.
  const replicatorShare = Math.floor(pool * share / 10000);
  const fullSplit = author === pool - replicatorShare && replicator === replicatorShare;
  const noneReleased = author === 0 && replicator === 0;
  const validSplit = verdict === 'REPLICATED_WITHIN_TOLERANCE'
    ? fullSplit
    : noneReleased || (count >= 2 && fullSplit);
  if (!validSplit) throw new Error('Readback royalty split does not match the verdict and allocation history.');
  return record as ReadbackRecord;
}

/** Map a readback verdict to a UI mode. Exhaustive: any other value throws instead of defaulting to success. */
export function modeFromVerdict(verdict: string): 'REPLICATED' | 'PARTIAL' | 'REFUTED' {
  switch (verdict) {
    case 'REPLICATED_WITHIN_TOLERANCE':
      return 'REPLICATED';
    case 'PARTIAL_CONVERGENCE':
      return 'PARTIAL';
    case 'REPLICATION_REFUTED':
      return 'REFUTED';
    default:
      throw new Error(`Unknown replication verdict: ${verdict}.`);
  }
}

/** Royalty unlock caused by this verdict alone. Only a success unlocks anything. */
export function unlockBpsForVerdict(verdict: string): number {
  return verdict === 'REPLICATED_WITHIN_TOLERANCE' ? 10000 : 0;
}

export interface DossierInput {
  readbackJson: string | null | undefined;
  discoveryId: string;
  txHash: string | null | undefined;
  receiptStatus: string | null | undefined;
  lifecyclePhase: string | null | undefined;
  network: { name: string; chainId: number; rpcEndpoint: string };
  boundContractAddress: string | null;
  connectedSigner: string | null;
}

export interface Dossier {
  protocol: string;
  network: {
    name: string;
    chainId: number;
    rpcEndpoint: string;
    boundContractAddress: string | null;
    connectedSigner: string | null;
  };
  onChainTransaction: {
    /** The FINALIZED transaction from this session, if this session performed
     * the write. Null for a readback-only export: the readback below is
     * itself the finalized on-chain state, and its JSON is embedded verbatim. */
    txHash: string | null;
    receiptStatus: string | null;
    lifecyclePhase: string;
    readbackDataJson: string;
  };
  /** How this dossier was produced. A readback-only export is a legitimate
   * verification path: a reviewer who opens the site, reads back the
   * finalized state and exports it must get a dossier — requiring a write
   * transaction in the same session would make the export unverifiable
   * without sending a transaction. */
  exportSource:
    | 'FINALIZED transaction in this session'
    | 'FINALIZED get_discovery readback (no transaction in this session)';
  discoveryFolio: string;
  title: string;
  preprintUrl: string;
  /** From readback only. */
  preprintSha256: string;
  replicationTelemetryUrl: null;
  /** From readback only; null when no replication has been read back. */
  replicationTelemetrySha256: string | null;
  equivalenceModes: {
    registration: string;
    replicationAudit: string;
  };
  verdict: ReadbackVerdict;
  status: string;
  success: boolean;
  epistemicConfidenceBps: number;
  royaltyUnlockBpsByThisVerdict: number;
  royaltySettlementUsdc: {
    totalPool: number;
    /** Cumulative amounts released so far, as read back. Not "released by this verdict". */
    leadAuthorReleasedCumulative: number;
    replicatorLabReleasedCumulative: number;
  };
  timestampIso: string;
}

/**
 * Build the exported epistemic dossier from a FINALIZED readback.
 * Throws (and the caller must not download anything) when there is no
 * FINALIZED readback, when the readback belongs to another discovery, or
 * when any readback field is missing or unknown. A readback obtained by a
 * plain get_discovery call — with no transaction in this session — is
 * sufficient: the readback IS the finalized on-chain state.
 */
export function buildDossierFromReadback(input: DossierInput): Dossier {
  if (input.lifecyclePhase !== 'READBACK_VERIFIED') {
    throw new Error('No FINALIZED readback yet. Export is disabled until get_discovery has been read back.');
  }
  const record = parseReadback(input.readbackJson);
  if (!record) throw new Error('No FINALIZED readback yet. Export is disabled until get_discovery has been read back.');
  if (record.id !== input.discoveryId) {
    throw new Error(`Readback belongs to ${record.id}, not ${input.discoveryId}.`);
  }
  const verdict = record.last_verdict;
  const fromSessionTx = Boolean(input.txHash) && input.receiptStatus === 'FINALIZED';
  return {
    protocol: 'HELIOSOPHIA // Epistemic Reproducibility & IP Royalty Ledger v2.0',
    network: {
      name: input.network.name,
      chainId: input.network.chainId,
      rpcEndpoint: input.network.rpcEndpoint,
      boundContractAddress: input.boundContractAddress,
      connectedSigner: input.connectedSigner,
    },
    onChainTransaction: {
      txHash: input.txHash ?? null,
      receiptStatus: input.receiptStatus ?? null,
      lifecyclePhase: input.lifecyclePhase,
      readbackDataJson: input.readbackJson as string,
    },
    exportSource: fromSessionTx
      ? 'FINALIZED transaction in this session'
      : 'FINALIZED get_discovery readback (no transaction in this session)',
    discoveryFolio: record.id,
    title: record.title,
    preprintUrl: record.preprint_url,
    preprintSha256: record.preprint_sha256,
    replicationTelemetryUrl: null,
    replicationTelemetrySha256: record.last_telemetry_sha256 ?? null,
    equivalenceModes: {
      registration: 'gl.eq_principle.prompt_non_comparative',
      replicationAudit: 'gl.eq_principle.prompt_comparative',
    },
    verdict,
    status: record.status,
    success: verdict === 'REPLICATED_WITHIN_TOLERANCE',
    epistemicConfidenceBps: record.epistemic_confidence_bps,
    royaltyUnlockBpsByThisVerdict: unlockBpsForVerdict(verdict),
    royaltySettlementUsdc: {
      totalPool: record.royalty_pool_usdc,
      leadAuthorReleasedCumulative: record.author_royalty_released,
      replicatorLabReleasedCumulative: record.replicator_royalty_released,
    },
    timestampIso: new Date().toISOString(),
  };
}
