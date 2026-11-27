const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");
const { verifyRecount } = require("../evidence/validation/recount.cjs");

const Phase = { Pending: 0n, Voting: 1n, AwaitingFinalization: 2n, Finalized: 3n };
const Outcome = { Pending: 0n, InsufficientParticipants: 1n, Awarded: 2n };
const candidateNames = ["Paper Garden", "City in Light", "Tidal Lines"];

async function at(timestamp) {
  await network.provider.send("evm_setNextBlockTimestamp", [timestamp]);
}

async function mineAt(timestamp) {
  await at(timestamp);
  await network.provider.send("evm_mine");
}

async function expectError(action, target, name, args = []) {
  await assert.rejects(action, (error) => {
    assert.equal(typeof error.data, "string", error.message);
    const decoded = target.interface.parseError(error.data);
    assert.equal(decoded?.name, name);
    assert.deepEqual([...decoded.args], args);
    return true;
  });
}

async function expectEvent(transaction, election, name, args) {
  const receipt = await (await transaction).wait();
  const event = receipt.logs.find((log) => log.fragment?.name === name);
  assert.ok(event, `Missing ${name}`);
  assert.deepEqual(event.args.toArray(true), args);
  return receipt;
}

describe("ExpoVote", function () {
  let factory;
  let organizer;
  let alice;
  let bob;
  let outsider;
  let startTime;
  let endTime;

  beforeEach(async function () {
    await network.provider.send("hardhat_reset");
    [organizer, alice, bob, outsider] = await ethers.getSigners();
    factory = await ethers.getContractFactory("ExpoVote");
    const latest = await ethers.provider.getBlock("latest");
    startTime = latest.timestamp + 60;
    endTime = startTime + 120;
  });

  async function deploy(minParticipants = 2, names = candidateNames) {
    const election = await factory.deploy(names, startTime, endTime, minParticipants);
    await election.waitForDeployment();
    return election;
  }

  async function register(election, ...voters) {
    for (const voter of voters) {
      await (await election.setEligibility(voter.address, true)).wait();
    }
  }

  it("registers voters, casts multiple selections, and awards the most popular work", async function () {
    const election = await deploy();
    async function checkTally(voters, expectedVotes) {
      const works = await Promise.all(candidateNames.map((_, id) => election.candidates(id)));
      assert.deepEqual(works.map((work) => work.name), candidateNames);
      assert.deepEqual(works.map((work) => work.votes), expectedVotes);
      assert.equal(await election.participantCount(), voters);
      const selections = expectedVotes.reduce((sum, votes) => sum + votes, 0n);
      assert.equal(await election.totalSelections(), selections);
    }

    assert.equal(await election.organizer(), organizer.address);
    assert.equal(await election.startTime(), BigInt(startTime));
    assert.equal(await election.endTime(), BigInt(endTime));
    assert.equal(await election.minParticipants(), 2n);
    assert.equal(await election.candidateCount(), 3n);
    assert.equal(await election.phase(), Phase.Pending);
    assert.equal(await election.outcome(), Outcome.Pending);

    await expectEvent(
      election.setEligibility(alice.address, true), election, "EligibilityChanged", [alice.address, true],
    );
    await register(election, bob);
    assert.equal(await election.eligible(alice.address), true);

    await at(startTime);
    const ballot = await expectEvent(
      election.connect(alice).vote([0, 1]), election, "BallotCast", [alice.address, [0n, 1n]],
    );
    assert.equal((await ethers.provider.getBlock(ballot.blockNumber)).timestamp, startTime);
    assert.equal(await election.phase(), Phase.Voting);
    await checkTally(1n, [1n, 1n, 0n]);
    await (await election.connect(bob).vote([1])).wait();
    await checkTally(2n, [1n, 2n, 0n]);

    assert.equal(await election.hasVoted(alice.address), true);
    assert.equal(await election.hasVoted(bob.address), true);
    assert.deepEqual((await election.getWinnerIds()).toArray(), []);

    await at(endTime);
    const result = await expectEvent(
      election.connect(outsider).finalize(), election, "ElectionFinalized", [Outcome.Awarded, 2n, [1n]],
    );
    assert.equal((await ethers.provider.getBlock(result.blockNumber)).timestamp, endTime);
    assert.equal(await election.phase(), Phase.Finalized);
    assert.equal(await election.outcome(), Outcome.Awarded);
    assert.deepEqual((await election.getWinnerIds()).toArray(), [1n]);
    await verifyRecount(election, await election.deploymentTransaction().wait(), result);
  });

  it("restricts eligibility changes to the organizer and freezes them at opening", async function () {
    const election = await deploy();
    await expectError(
      () => election.connect(outsider).setEligibility(alice.address, true), election, "OnlyOrganizer",
    );
    assert.equal(await election.eligible(alice.address), false);
    await register(election, alice, bob);
    await expectEvent(
      election.setEligibility(bob.address, false), election, "EligibilityChanged", [bob.address, false],
    );

    await at(startTime);
    await expectError(() => election.setEligibility(bob.address, true), election, "EligibilityClosed");
    assert.equal((await ethers.provider.getBlock("latest")).timestamp, startTime);
    await expectError(() => election.setEligibility(alice.address, false), election, "EligibilityClosed");
    assert.equal(await election.eligible(alice.address), true);
    assert.equal(await election.eligible(bob.address), false);
    await expectError(() => election.connect(bob).vote([0]), election, "IneligibleVoter");
  });

  it("rejects ineligible and repeat voters", async function () {
    const election = await deploy();
    await register(election, alice);
    await mineAt(startTime);
    await expectError(() => election.connect(outsider).vote([0]), election, "IneligibleVoter");
    await (await election.connect(alice).vote([0])).wait();
    await expectError(() => election.connect(alice).vote([1]), election, "AlreadyVoted");
    assert.equal(await election.participantCount(), 1n);
    assert.equal(await election.totalSelections(), 1n);
    assert.equal((await election.candidates(1)).votes, 0n);
  });

  it("rejects malformed ballots without consuming the voter's one submission", async function () {
    const names = [...candidateNames, "Quiet Motion"];
    const election = await deploy(1, names);
    await register(election, alice);
    await mineAt(startTime);

    await expectError(() => election.connect(alice).vote([]), election, "InvalidSelectionCount");
    await expectError(() => election.connect(alice).vote([0, 1, 2, 3]), election, "InvalidSelectionCount");
    await expectError(() => election.connect(alice).vote([0, 4]), election, "InvalidCandidate", [4n]);
    await expectError(() => election.connect(alice).vote([0, 1, 0]), election, "DuplicateCandidate", [0n]);

    assert.equal(await election.hasVoted(alice.address), false);
    assert.equal(await election.participantCount(), 0n);
    assert.equal(await election.totalSelections(), 0n);
    assert.equal((await election.candidates(0)).votes, 0n);
    await (await election.connect(alice).vote([0, 1, 2])).wait();
    assert.equal(await election.participantCount(), 1n);
    assert.equal(await election.totalSelections(), 3n);
  });

  it("rejects votes before opening and at the closing timestamp", async function () {
    const election = await deploy();
    await register(election, alice, bob);

    await at(startTime - 1);
    await expectError(() => election.connect(alice).vote([0]), election, "VotingClosed");
    await at(endTime - 1);
    await (await election.connect(alice).vote([0])).wait();
    await at(endTime);
    await expectError(() => election.connect(bob).vote([1]), election, "VotingClosed");
    assert.equal((await ethers.provider.getBlock("latest")).timestamp, endTime);
    assert.equal(await election.phase(), Phase.AwaitingFinalization);
    assert.equal(await election.participantCount(), 1n);
  });

  it("rejects premature and repeated finalization and preserves the published result", async function () {
    const election = await deploy(1);
    await register(election, alice);
    await at(startTime);
    await (await election.connect(alice).vote([2])).wait();

    await at(endTime - 1);
    await expectError(() => election.finalize(), election, "FinalizationTooEarly");
    assert.equal(await election.outcome(), Outcome.Pending);
    await at(endTime);
    await (await election.finalize()).wait();
    await expectError(() => election.connect(outsider).finalize(), election, "AlreadyFinalized");
    assert.equal(await election.outcome(), Outcome.Awarded);
    assert.deepEqual((await election.getWinnerIds()).toArray(), [2n]);
  });

  it("uses the number of voters rather than selections for the award threshold", async function () {
    const election = await deploy(2);
    await register(election, alice);
    await at(startTime);
    await (await election.connect(alice).vote([0, 1, 2])).wait();
    assert.equal(await election.totalSelections(), 3n);

    await at(endTime);
    const result = await expectEvent(
      election.finalize(), election, "ElectionFinalized", [Outcome.InsufficientParticipants, 1n, []],
    );
    await verifyRecount(election, await election.deploymentTransaction().wait(), result);
    assert.equal(await election.phase(), Phase.Finalized);
    assert.equal(await election.outcome(), Outcome.InsufficientParticipants);
    assert.deepEqual((await election.getWinnerIds()).toArray(), []);
  });

  it("records an insufficient turnout result when no one votes", async function () {
    const election = await deploy(1, candidateNames.slice(0, 2));
    await at(endTime);
    await (await election.finalize()).wait();
    assert.equal(await election.outcome(), Outcome.InsufficientParticipants);
    assert.equal(await election.participantCount(), 0n);
    assert.equal(await election.totalSelections(), 0n);
    assert.deepEqual((await election.getWinnerIds()).toArray(), []);
  });

  it("awards every tied leader and excludes candidates with fewer votes", async function () {
    const election = await deploy();
    await register(election, alice, bob);
    await at(startTime);
    await (await election.connect(alice).vote([0, 1])).wait();
    await (await election.connect(bob).vote([0, 1, 2])).wait();
    await at(endTime);
    const result = await expectEvent(
      election.finalize(), election, "ElectionFinalized", [Outcome.Awarded, 2n, [0n, 1n]],
    );
    await verifyRecount(election, await election.deploymentTransaction().wait(), result);
    assert.deepEqual((await election.getWinnerIds()).toArray(), [0n, 1n]);
  });

  it("finalizes a tie across the full set of 20 candidates", async function () {
    const names = Array.from({ length: 20 }, (_, index) => `Work ${index + 1}`);
    const candidateIds = names.map((_, index) => index);
    const election = await deploy(7, names);
    const voters = (await ethers.getSigners()).slice(1, 8);
    await register(election, ...voters);
    await at(startTime);
    for (const [index, voter] of voters.entries()) {
      const firstSelection = index * 3;
      await (await election.connect(voter).vote(candidateIds.slice(firstSelection, firstSelection + 3))).wait();
    }

    await at(endTime);
    await (await election.finalize()).wait();
    assert.equal(await election.candidateCount(), 20n);
    assert.equal(await election.participantCount(), 7n);
    assert.equal(await election.totalSelections(), 20n);
    assert.deepEqual((await election.getWinnerIds()).toArray(), candidateIds.map(BigInt));
  });

  it("rejects candidate counts outside the range of 2 to 20", async function () {
    const tooMany = Array.from({ length: 21 }, (_, index) => `Work ${index + 1}`);
    await expectError(
      () => factory.deploy(["Only work"], startTime, endTime, 1), factory, "InvalidCandidateCount",
    );
    await expectError(() => factory.deploy(tooMany, startTime, endTime, 1), factory, "InvalidCandidateCount");
  });

  it("rejects an opening time that is not in the future or a closing time before voting", async function () {
    const current = (await ethers.provider.getBlock("latest")).timestamp;
    await expectError(
      () => factory.deploy(candidateNames, current, endTime, 1), factory, "InvalidSchedule",
    );
    await expectError(
      () => factory.deploy(candidateNames, startTime, startTime, 1), factory, "InvalidSchedule",
    );
  });

  it("rejects a zero participation threshold", async function () {
    await expectError(
      () => factory.deploy(candidateNames, startTime, endTime, 0), factory, "InvalidParticipationThreshold",
    );
  });
});
