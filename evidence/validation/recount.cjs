const assert = require("node:assert/strict");
const { Contract, JsonRpcProvider } = require("ethers");

async function verifyRecount(election, deployment, settlement) {
  assert.equal(deployment.contractAddress, await election.getAddress(), "Wrong deployment receipt");
  const blocks = [deployment.blockNumber, settlement.blockNumber];
  const [ballots, finalizations, candidateCount, quorum] = await Promise.all([
    election.queryFilter(election.filters.BallotCast(), ...blocks),
    election.queryFilter(election.filters.ElectionFinalized(), ...blocks),
    election.candidateCount(),
    election.minParticipants(),
  ]);
  assert.equal(finalizations.length, 1, "Expected one finalization");
  const [finalization] = finalizations;
  assert.equal(finalization.transactionHash, settlement.hash, "Wrong finalization receipt");

  const voters = new Set();
  const tallies = Array(Number(candidateCount)).fill(0n);
  for (const { args } of ballots) {
    assert.ok(!voters.has(args.voter), `Repeated ballot from ${args.voter}`);
    voters.add(args.voter);
    for (const id of args.selections) tallies[id] += 1n;
  }

  const turnout = BigInt(voters.size);
  const selections = tallies.reduce((sum, votes) => sum + votes, 0n);
  const highest = tallies.reduce((a, b) => a > b ? a : b);
  const winners = [];
  if (turnout >= quorum) {
    for (const [id, votes] of tallies.entries()) {
      if (votes === highest) winners.push(BigInt(id));
    }
  }
  const outcome = turnout >= quorum ? 2n : 1n; // Awarded or InsufficientParticipants
  assert.deepEqual(finalization.args.toArray(true), [outcome, turnout, winners], "Finalization event");

  const [works, count, total, storedOutcome, storedWinners] = await Promise.all([
    Promise.all(tallies.map((_, id) => election.candidates(id))),
    election.participantCount(), election.totalSelections(), election.outcome(), election.getWinnerIds(),
  ]);
  assert.deepEqual(works.map((work) => work.votes), tallies, "Candidate tallies");
  assert.equal(count, turnout, "Turnout");
  assert.equal(total, selections, "Total selections");
  assert.equal(storedOutcome, outcome, "Outcome");
  assert.deepEqual([...storedWinners], winners, "Winner IDs");
  return { turnout, selections, tallies, winners };
}

async function main() {
  const record = require("../../deployments/sepolia.json");
  const { url } = require("hardhat").config.networks.sepolia;
  const provider = new JsonRpcProvider(url, record.chainId);
  try {
    const election = new Contract(record.address, record.abi, provider);
    const [deployment, settlement] = await Promise.all([
      provider.getTransactionReceipt(record.transactionHash),
      provider.getTransactionReceipt(record.finalizationTransactionHash),
    ]);
    assert.ok(deployment && settlement, "Could not find both Sepolia receipts");
    const { turnout, selections, tallies, winners } = await verifyRecount(election, deployment, settlement);
    console.log(`Sepolia blocks ${deployment.blockNumber} to ${settlement.blockNumber}`);
    console.log(`${turnout} voters, ${selections} selections, tallies [${tallies.join(", ")}], winner IDs [${winners.join(", ")}]`);
    console.log("Recount matches the finalization event and contract state.");
  } finally {
    provider.destroy();
  }
}

module.exports = { verifyRecount };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
