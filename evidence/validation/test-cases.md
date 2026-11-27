# ExpoVote contract validation

The 27 November 2026 rerun used Node.js 22.14.0, Hardhat 2.28.6, ethers 6.14.0 and Solidity 0.8.28 (commit 7893614a). The optimizer used 200 runs and targeted Cancun. Transactions ran on the in-process Hardhat network, chain ID 31337, with its Osaka execution rules. Each unit test started on a reset chain. The organizer, Alice, Bob and the unregistered caller were separate local signers. Candidate IDs are zero-based.

From the ExpoVote project root, with the locked dependencies installed, run:

```sh
npm run compile -- --force
npm test -- --no-compile --network hardhat
npx --no-install hardhat run --network hardhat --no-compile evidence/validation/measure-gas.cjs
```

[Unit tests](../../test/ExpoVote.test.js) · [Gas measurement script](measure-gas.cjs) · [Console output](hardhat.txt)

## Unit test results

| ID | Purpose and preconditions | Input or steps | Expected result | Observed result | Status |
|---|---|---|---|---|---|
| T01 | Complete an election with 3 candidates and a minimum turnout of 2. | Register Alice and Bob. At opening Alice selects [0,1], Bob selects [1]. An unregistered account finalizes at closing. | Emit registration, ballot and finalization events with matching arguments. Award candidate 1. | After each ballot the tallies were [1,1,0] and [1,2,0]. Turnout rose from 1 to 2 and total selections from 2 to 3. The events matched and winner IDs were [1]. | Pass |
| T02 | Restrict eligibility changes to the organizer before voting opens. | Attempt registration as an outsider. Register Alice and Bob as organizer, revoke Bob, then try changing both accounts at opening. Bob tries to vote. | Reject the outsider and late changes. Preserve the revocation. | `OnlyOrganizer`, `EligibilityClosed` and `IneligibleVoter` matched. Bob's revocation event was emitted and Alice remained eligible. | Pass |
| T03 | Enforce eligibility and one ballot per registered address while voting is open. | Outsider tries [0]. Alice votes [0] and then tries [1]. | Reject outsider and repeat ballot. Count only the first accepted selection. | `IneligibleVoter` and `AlreadyVoted` matched. Counts stayed at 1 voter, 1 selection and 0 votes for candidate 1. | Pass |
| T04 | Validate selections before recording a ballot. Alice is eligible and 4 candidates exist. | Submit [], [0,1,2,3], [0,4] and [0,1,0], then [0,1,2]. | Reject empty, oversized, out-of-range and duplicate selections. Keep Alice eligible to cast a valid ballot. | Two `InvalidSelectionCount` errors, `InvalidCandidate(4)` and `DuplicateCandidate(0)` matched. Counts stayed at zero until the valid ballot recorded 3 selections. | Pass |
| T05 | Check the first and last admissible voting times. | Submit at start − 1, end − 1 and exactly end. T01 separately submits at exactly start. | Accept blocks inside the half-open interval [start, end). | Both out-of-window calls returned `VotingClosed`. The ballot at end − 1 succeeded. The phase at end was awaiting finalization. | Pass |
| T06 | Preserve a published award. An eligible voter selects candidate 2 and reaches quorum. | Finalize at end − 1, exactly end, and once more from another account. | Reject early and repeated calls. Publish once. | `FinalizationTooEarly` and `AlreadyFinalized` matched. Winner IDs remained [2]. | Pass |
| T07 | Count people towards quorum. Minimum turnout is 2. | One eligible account selects 3 candidates. Finalize at closing. | One voter falls short of quorum even with 3 selections. | The finalization event recorded insufficient turnout, 1 voter and no winners. | Pass |
| T08 | Close an election with zero turnout, 2 candidates and a minimum of 1 voter. | Finalize at closing without registering or casting any ballots. | Record insufficient turnout and an empty winner list. | The outcome matched. Voters and selections both remained zero. | Pass |
| T09 | Award all tied leaders and exclude lower-scoring candidates. | Two voters submit [0,1] and [0,1,2]. Finalize. | Candidates 0 and 1 share the award. | The finalization event and stored winner list both returned [0,1]. | Pass |
| T10 | Exercise the 20-candidate cap with 7 voters. | Give each candidate one vote across 7 ballots, then finalize. | Award all 20 tied candidates in index order. | Stored 7 voters, 20 selections and winner IDs 0 through 19. | Pass |
| T11 | Reject candidate counts outside the supported range. | Attempt deployments with 1 and 21 candidates. T08 and T10 exercise 2 and 20. | Reject both out-of-range configurations. | Both attempts returned `InvalidCandidateCount`. | Pass |
| T12 | Reject invalid election schedules. | Attempt deployment with the start set to the latest observed timestamp, then with end equal to start. | Reject a start that is no longer in the future and a zero-length voting window. | Both attempts returned `InvalidSchedule`. | Pass |
| T13 | Require a positive participation threshold. | Attempt deployment with minimum turnout 0. | Reject the configuration. | The constructor returned `InvalidParticipationThreshold`. | Pass |

## Recount from ballot events

T01 (one winner), T07 (turnout below quorum) and T09 (two tied winners) also ran the [event recount](recount.cjs) against their local contracts. It counts distinct voters and each selection in the `BallotCast` logs, then applies the election's turnout threshold. It compares those results with the finalization event and the stored counts and winners.

Running `npm run recount` repeated the check on the completed Sepolia election, from deployment through finalization. The two ballots contained [0,1] and [1]. [Sepolia receipts](../sepolia-vote/transactions.txt)

```text
Sepolia blocks 12201270 to 12201353
2 voters, 3 selections, tallies [1, 2, 0], winner IDs [1]
Recount matches the finalization event and contract state.
```

## Gas at the configured limits

G01 used 20 candidates and a quorum of 7. The first ballot selected IDs [0,1,2] and consumed **164,541 gas**. The next five ballots each selected three previously unselected works and consumed **130,353 gas** each. At that point the participant and selection counters already held nonzero values. The seventh ballot selected the last two works and consumed **106,995 gas**.

G02 finalized the same election with all 20 candidates tied at one vote each. The transaction consumed **562,657 gas** and returned IDs 0 through 19. Both G01 and G02 passed. The measurements come from mined local transaction receipts and depend on the input and existing storage values.

After each ballot the script independently counted the submitted choices and compared the result with all 20 on-chain tallies. It also checked that turnout stayed within the registered population, each tally stayed within turnout, and total selections equalled the sum of tallies and stayed between one and three selections per voter.
