const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");

async function main() {
  assert.equal(network.name, "hardhat", "Run on the in-process Hardhat network");
  const [, ...accounts] = await ethers.getSigners();
  const voters = accounts.slice(0, 7);
  const names = Array.from({ length: 20 }, (_, id) => `Work ${id + 1}`);
  const ids = names.map((_, id) => id);
  const tallies = names.map(() => 0n);
  const start = (await ethers.provider.getBlock("latest")).timestamp + 60;
  const end = start + 120;
  const factory = await ethers.getContractFactory("ExpoVote");
  const election = await factory.deploy(names, start, end, voters.length);
  await election.waitForDeployment();
  for (const voter of voters) {
    await (await election.setEligibility(voter.address, true)).wait();
  }

  await network.provider.send("evm_setNextBlockTimestamp", [start]);
  for (const [index, voter] of voters.entries()) {
    const choices = ids.slice(index * 3, index * 3 + 3);
    const receipt = await (await election.connect(voter).vote(choices)).wait();
    assert.equal(receipt.status, 1);
    for (const id of choices) tallies[id] += 1n;
    const observed = await Promise.all(ids.map(async (id) => (await election.candidates(id)).votes));
    const participants = await election.participantCount();
    const selections = await election.totalSelections();
    assert.deepEqual(observed, tallies);
    assert.equal(participants, BigInt(index + 1));
    assert(participants <= BigInt(voters.length));
    assert.equal(selections, tallies.reduce((sum, votes) => sum + votes, 0n));
    assert(participants <= selections && selections <= 3n * participants);
    assert(observed.every((votes) => votes <= participants));
    console.log(`Ballot ${index + 1} | candidate IDs [${choices.join(", ")}] | ${receipt.gasUsed} gas`);
  }

  await network.provider.send("evm_setNextBlockTimestamp", [end]);
  const result = await (await election.finalize()).wait();
  assert.equal(result.status, 1);
  assert.equal(await election.outcome(), 2n);
  assert.deepEqual(Array.from(await election.getWinnerIds()), ids.map(BigInt));
  console.log(`Finalize | 20 tied winners | ${result.gasUsed} gas`);
  console.log("Checked all candidate tallies after each ballot. Final state: 7 voters, 20 selections, winner IDs 0 through 19.");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
