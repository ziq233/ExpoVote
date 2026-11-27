# ExpoVote smart contract security review

The review on 25 November 2026 covered the Solidity contract controlling registration, voting and finalization. It combined Slither analysis, a manual review of the state transitions and public interface, and local Hardhat tests. Wallet software, RPC infrastructure and the browser interface were outside the contract audit.

## Build and analysis

The reviewed [ExpoVote.sol](../contracts/ExpoVote.sol) has SHA-256 `e8bf9b2973cd77e7088c8b15afe59ea6db2ebd862417effdad62665550d227cc`. The source matched the locally retained standard JSON input used for Etherscan verification. The fresh Hardhat build used Solidity 0.8.28 (commit 7893614a), Cancun and 200 optimizer runs. Slither 0.11.6 used crytic-compile 0.4.2 to read that build.

Run from the project root with the project dependencies installed and Slither on the path:

```sh
npm run compile -- --force
slither . --compile-force-framework hardhat --hardhat-ignore-compile --disable-color
```

The recorded run also requested JSON output with `--json <new-output-path>`. Slither analyzed one contract with 102 detectors. Its JSON marked the analysis successful and its CLI returned 255 with findings. It reported one Medium and five Low findings, all with Medium confidence. The full detector messages are in the [scan log](slither.txt). Test identifiers below refer to the [validation results](../evidence/validation/test-cases.md).

## Findings and disposition

| ID and Slither severity | Location in ExpoVote.sol | Potential impact | Assessment and disposition | Retest evidence |
|---|---|---|---|---|
| S01 · Medium · uninitialized-local | `finalize`, line 116 | An incorrect starting maximum could yield an incorrect winner list. | Solidity initializes this local `uint256` to zero. The first pass finds the highest unsigned tally, then the second collects every candidate matching it. No correctness defect was confirmed. Source retained. | T01 returned the sole winner, T09 returned only the two tied leaders, and T10/G02 returned all 20 tied candidates. |
| S02 · Low · timestamp | Constructor, line 63 | A deployment submitted shortly before its intended start can miss the window and revert before the election is created. | The future-start check uses the deployment block time. Deployment planning must allow time for inclusion and registration. Accepted timing constraint. | T12 rejected a start no longer in the future and an end equal to start. T01 accepted a future schedule. |
| S03 · Low · timestamp | `setEligibility`, line 78 | A last-minute eligibility change can miss the registration cutoff. | The organizer may change eligibility only while the block timestamp is strictly less than the opening time. Accepted cutoff rule. | T02 changed and revoked eligibility before opening, rejected changes starting at the opening block and preserved the earlier state. |
| S04 · Low · timestamp | `vote`, line 85 | A ballot sent while the wallet still displays an open election can be included at or after closing and rejected. | Eligibility to vote is evaluated in the inclusion block over [start, end). The sender's local clock and submission time give no guarantee of inclusion. Accepted timing limitation. | T01 accepted a ballot exactly at start. T05 rejected start − 1, accepted end − 1 and rejected exactly end. |
| S05 · Low · timestamp | `finalize`, line 110 | Early settlement would close a live election. Finalization may occur later than the scheduled closing time. | Any address can trigger settlement from the closing block onward. Publication requires a successful transaction. Accepted design. | T06 rejected early and repeated settlement. T01 finalized from an unregistered account exactly at end. |
| S06 · Low · timestamp | `phase`, lines 133–134 | A status read can become stale by the time a later transaction is included. | The view reports the phase of the block being read. The write functions independently enforce their time checks. Accepted timing limitation. | T01 observed pending, voting and finalized phases. T05 observed awaiting finalization exactly at end. |

No Solidity edits were made during the review. The timestamp observations still apply. The boundary tests verify the implemented cutoff rules, while real network inclusion times remain variable.

## Manual review

| Area | Control inspected | Evidence or remaining limitation |
|---|---|---|
| Registration and trust | Only the immutable organizer can change eligibility before opening (lines 76–81). | T02 verified access control and revocation. The organizer checks real-world identities off-chain. The contract enforces one ballot per registered address and relies on the organizer to assign one address per person. |
| Ballot validation and repeated execution | `vote` checks eligibility, prior participation, length, candidate bounds and duplicate IDs before any tally changes (lines 84–106). | T03 and T04 verified the reverts and counts. An invalid ballot left the voter able to submit a valid one. |
| Accounting and arithmetic | Every accepted ballot increments turnout once and adds one vote per distinct selection. Solidity 0.8.28 uses checked arithmetic here. | G01 checked every tally after each of seven ballots against an independent count, including the turnout and selection bounds. T07 checked that multiple selections could not satisfy quorum for one voter. |
| Gas and availability | Ballots accept at most 3 choices. Finalization iterates over at most 20 candidates and does not iterate over voters. | G01 measured 164,541 gas for the first three-choice ballot in its fixture. G02 returned all 20 winners using 562,657 gas. An election still needs someone to submit the finalization transaction. |
| External calls and assets | The three state-changing methods perform no external calls or asset transfers. There are no payable entry points or token interfaces. | Source inspection found no external callback in the voting or settlement path. The contract awards a result without paying a prize. |
| Privacy and live tallies | The ballot event associates an address with its selected candidate IDs. The vote counts are publicly readable during the election. | The Sepolia [transaction evidence](../evidence/sepolia-vote/transactions.txt) shows the selections. A voter can see earlier votes before deciding. This design suits public exhibition voting and offers no ballot secrecy. |
| Operational limits | The organizer and schedule are fixed at construction. There is no pause, organizer replacement or post-opening eligibility correction. | A lost organizer key can prevent outstanding registrations. If too few addresses are registered or vote, T07 and T08 show the election can close without an award. |
