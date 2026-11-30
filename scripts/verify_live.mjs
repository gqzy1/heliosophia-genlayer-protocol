import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import ts from 'typescript';
import {createClient} from 'genlayer-js';
import {studionet} from 'genlayer-js/chains';
import {TransactionHashVariant} from 'genlayer-js/types';

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const deployment = readJson('../onchain-deployment-proof.json');
const partial = readJson('../docs/evidence/partial-case.json');
const review = readJson('../docs/evidence/review-readback.json');
const browser = readJson('../docs/evidence/browser-lifecycle-v2.json');
const address = deployment.contractAddress;
const endpoint = 'https://studio.genlayer.com/api';
const client = createClient({chain: studionet, endpoint});

assert.equal(await client.getChainId(), 61999);
const local = readFileSync(new URL('../contracts/heliosophia_ledger.py', import.meta.url));
const source = await client.request({method: 'gen_getContractCode', params: [address]});
assert.deepEqual(Buffer.from(source, 'base64'), local);
const sha = createHash('sha256').update(local).digest('hex');
assert.equal(sha, deployment.sourceSha256);
console.log('Stable Studionet 61999, exact deployed source SHA-256', sha);

const cases = [
  browser.state,
  deployment.lastOnchainState,
  partial.lastOnchainState,
  review.readbacks.baselineBaseline,
  review.readbacks.refuted,
];
let browserReadback;
for (const expected of cases) {
  const state = await client.readContract({
    address, functionName: 'get_discovery', args: [expected.id],
    transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
  });
  assert.deepEqual(JSON.parse(state), expected, expected.id);
  if (expected.id === browser.discoveryId) browserReadback = state;
  console.log(expected.id, expected.last_verdict, expected.epistemic_confidence_bps);
}

async function verifyReceipt(hash, expectedError) {
  const transaction = await client.getTransaction({hash});
  assert.equal(transaction.hash, hash);
  assert.equal((transaction.to_address ?? transaction.recipient).toLowerCase(), address.toLowerCase());
  assert.equal(transaction.statusName, 'FINALIZED');
  assert.equal(transaction.leader_only, false);
  assert.equal(transaction.execution_mode, 'NORMAL');
  assert.equal(transaction.result_name ?? transaction.resultName, 'MAJORITY_AGREE');
  const leader = transaction.consensus_data.leader_receipt.filter(receipt => receipt.mode === 'leader').at(-1);
  assert.equal(leader.execution_result, expectedError ? 'ERROR' : 'SUCCESS');
  if (expectedError) {
    assert.ok(JSON.stringify(leader).includes(expectedError));
  } else {
    assert.equal(leader.result.status, 'return');
  }
  console.log(hash, transaction.statusName, leader.execution_result, expectedError ?? '');
}

for (const hash of [...Object.values(deployment.transactions), ...Object.values(partial.transactions), ...Object.values(browser.transactions)]) {
  await verifyReceipt(hash);
}
for (const {hash, expectedError} of Object.values(review.transactions)) {
  await verifyReceipt(hash, expectedError);
}

const getSnapshot = async ({hash}) => {
  const tx = await client.request({method: 'gen_getStudioTransactionByHash', params: [hash, true]});
  assert.equal(tx.tx_id, hash);
  const snapshot = tx.contract_snapshot;
  assert.equal(snapshot.contract_address.toLowerCase(), address.toLowerCase());
  assert.ok(Object.keys(snapshot.states.accepted).length > 0);
  return snapshot.states.accepted;
};
assert.deepEqual(
  await getSnapshot(review.transactions.duplicateRegistration),
  await getSnapshot(review.transactions.refutation),
  'Duplicate registration changed contract storage',
);
console.log('Duplicate registration left historical contract storage unchanged');

for (const id of ['HLS-2026-0188', 'HLS-2026-0245']) {
  const raw = await client.readContract({
    address, functionName: 'get_discovery', args: [id],
    transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
  });
  assert.deepEqual(JSON.parse(raw), {}, id);
  console.log(id, 'absent from finalized state');
}

const hashFixture = name => createHash('sha256')
  .update(readFileSync(new URL('../public/evidence/' + name, import.meta.url))).digest('hex');
for (const state of cases) assert.equal(state.preprint_sha256, hashFixture('preprint.txt'));
for (const state of [browser.state, deployment.lastOnchainState, review.readbacks.refuted]) {
  assert.equal(state.last_telemetry_sha256, hashFixture('replication.json'));
}
assert.equal(partial.lastOnchainState.last_telemetry_sha256, hashFixture('replication-partial.json'));

const dossierSource = readFileSync(new URL('../src/utils/dossier.ts', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(dossierSource, {
  compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020},
});
const {buildDossierFromReadback} = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const record = JSON.parse(browserReadback);
const dossier = buildDossierFromReadback({
  readbackJson: browserReadback, discoveryId: browser.discoveryId,
  txHash: null, receiptStatus: null, lifecyclePhase: 'READBACK_VERIFIED',
  network: {name: deployment.network, chainId: 61999, rpcEndpoint: endpoint},
  boundContractAddress: address, connectedSigner: null,
});
assert.equal(dossier.preprintSha256, record.preprint_sha256);
assert.equal(dossier.replicationTelemetrySha256, record.last_telemetry_sha256);
assert.equal(dossier.replicationTelemetryUrl, null);
assert.equal(dossier.epistemicConfidenceBps, record.epistemic_confidence_bps);
assert.equal(dossier.verdict, record.last_verdict);
assert.equal(dossier.status, record.status);
assert.deepEqual(dossier.royaltySettlementUsdc, {
  totalPool: record.royalty_pool_usdc,
  leadAuthorReleasedCumulative: record.author_royalty_released,
  replicatorLabReleasedCumulative: record.replicator_royalty_released,
});
const dossierPath = new URL('../docs/evidence/finalized-dossier.json', import.meta.url);
if (process.argv.includes('--write-dossier')) {
  writeFileSync(dossierPath, JSON.stringify(dossier, null, 2) + '\n');
} else {
  const stored = JSON.parse(readFileSync(dossierPath, 'utf8'));
  assert.ok(Number.isFinite(Date.parse(stored.timestampIso)));
  assert.deepEqual({...stored, timestampIso: dossier.timestampIso}, dossier);
}
console.log('Dossier fields and fixture SHA-256 digests verified');
