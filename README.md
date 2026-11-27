# ExpoVote

SUN YONG · CSIT5760 Individual Project

ExpoVote runs an audience choice award for an exhibition. The organizer registers visitors' wallets before voting opens, and each registered wallet can cast one ballot for one to three different works. Every selected work gets one vote, while each ballot counts once toward the minimum turnout. If turnout falls short, no award is given. If multiple works tie for first place, they share the award.

## Sepolia result

**City in Light won with two votes** on 24 November 2026. Both voters chose City in Light. One also chose Paper Garden, and neither chose Tidal Lines. [Transaction receipts](evidence/sepolia-vote/transactions.txt) · [Final result screenshot](evidence/sepolia-vote/04-final-result.jpg)

| Sepolia contract (chain ID `11155111`) | Verified source on Etherscan |
| --- | --- |
| Completed election | [`0x944A2e2e49fCcB4Bf30D8071C83D5e85Cb909249`](https://sepolia.etherscan.io/address/0x944A2e2e49fCcB4Bf30D8071C83D5e85Cb909249#code) |
| Earlier registration rehearsal | [`0x532893C94cd8d93571A6eB07E5CaD763d706591d`](https://sepolia.etherscan.io/address/0x532893C94cd8d93571A6eB07E5CaD763d706591d#code) |

On the completed contract's **Read Contract** tab, `participantCount()` returns `2`, `totalSelections()` returns `3`, and `getWinnerIds()` returns `[1]`. Query `candidates(1)` to look up the winning work.

After `npm ci`, run `npm run recount` to count the published ballots yourself. It reads Sepolia through a public RPC, checks the three tallies against contract storage and compares the winners with the finalization event. No wallet is needed.

## Setup and tests

Tested with Node.js 22.14.0 and npm 10.9.2. Run these commands in the directory containing `package.json`.

```sh
npm ci
npm run compile
npm test
```

The build uses Hardhat 2.28.6, `@nomicfoundation/hardhat-ethers` 3.1.3, ethers 6.14.0, and solc-js 0.8.28 (targeting Cancun with 200 optimizer runs). The contract has no external Solidity dependencies.

All 13 tests pass, covering voter eligibility, voting windows, duplicate ballots, turnout thresholds, and ties. In the first test, two ballots overlap on one work and every tally is verified after each vote. [Test cases](evidence/validation/test-cases.md) · [Test and gas output](evidence/validation/hardhat.txt)

After compiling, use this command to measure gas for a three-choice ballot and a 20-way tie.

```sh
npx --no-install hardhat run --network hardhat --no-compile evidence/validation/measure-gas.cjs
```

## Use the demo

**View the Sepolia result.** After `npm ci`, run `npm run demo:sepolia` and open `http://127.0.0.1:5173`. The page reads the completed election directly without requiring a wallet connection. [Deployment record](deployments/sepolia.json)

**Cast a ballot locally.** If the Sepolia demo is running, stop it with `Ctrl+C` to free port 5173. The local settings allow one minute before voting opens and four minutes to vote. If fewer than two voters take part, the election ends without a winner. [Election settings](scripts/election.local.json)

1. Start a local node with `npm run chain` and keep it running. Add the network to MetaMask (RPC URL `http://127.0.0.1:8545`, chain ID `31337`, currency `ETH`), then import Hardhat test accounts 1 and 2.
2. In a second terminal, run `npm run deploy:local`. Account 0 deploys the contract and registers accounts 1 and 2, printing the UTC opening and closing times.
3. Run `npm run demo` and open `http://127.0.0.1:5173`. Connect account 1 and choose one to three works once voting opens. Select **Cast vote** on the demo page, then confirm the transaction in MetaMask. Switch to account 2 and submit the second ballot.
4. Once voting closes, click **Finalize results** and confirm (any account can trigger finalization). Restarting the local chain resets everything.

## Deploy a new election on Sepolia

Copy [Sepolia settings](scripts/election.sepolia.json) and point `EXPO_VOTE_ELECTION` to the copy. Fill in the organizer address, unique voter addresses, candidate works, schedule, and minimum turnout, then fund the organizer and voter wallets with Sepolia ETH.

1. Run `npm run check:sepolia` to verify balances and estimate deployment gas.
2. Export `SEPOLIA_DEPLOYER_KEY` in your shell with the organizer's private key (keep it out of the JSON file), then run `npm run deploy:sepolia` to deploy and register voters.
3. Run `npm run demo:sepolia -- --latest` and open `http://127.0.0.1:5173` to interact with the new election via MetaMask on Sepolia.

The deployment script saves the contract address to `cache/demo-sepolia-deployment.json` before registering voters. If registration is interrupted, run `npm run register:sepolia` before voting opens. It registers listed wallets with no previous eligibility event. Wallets revoked by the organizer stay revoked.

## Security and limitations

Ballots are public on-chain, so anyone can see which works a given wallet voted for. Since the contract only enforces one ballot per registered address, verifying visitor identities happens off-chain. A vote counts only if its transaction is mined before the closing timestamp, and finalization simply records the winning IDs on-chain—the contract holds no prize funds.

Slither 0.11.6 (with crytic-compile 0.4.2) reported six findings. The single medium finding flags the local variable tracking the highest vote count, which Solidity safely initializes to zero (and our tests explicitly cover both single and tied winners). The five low-severity findings concern the use of block timestamps for the voting schedule. [Audit findings and retests](audit/findings.md) · [Slither output](audit/slither.txt)
