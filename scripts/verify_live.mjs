import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createClient} from 'genlayer-js';
import {studionet} from 'genlayer-js/chains';
import {TransactionHashVariant} from 'genlayer-js/types';

const readJson = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const deployment = readJson('../onchain-deployment-proof.json');
const partial = readJson('../docs/evidence/partial-case.json');
const review = readJson('../docs/evidence/review-readback.json');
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
  deployment.lastOnchainState,
  partial.lastOnchainState,
  review.readbacks.baselineBaseline,
  review.readbacks.refuted,
];
for (const expected of cases) {
  const state = await client.readContract({
    address, functionName: 'get_discovery', args: [expected.id],
    transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
  });
  assert.deepEqual(JSON.parse(state), expected, expected.id);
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

for (const hash of [...Object.values(deployment.transactions), ...Object.values(partial.transactions)]) {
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
