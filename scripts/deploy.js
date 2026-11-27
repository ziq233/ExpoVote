const { mkdir, readFile, rename, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { artifacts, ethers, network } = require("hardhat");

async function main() {
  const sepolia = network.name === "sepolia";
  if (!sepolia && network.name !== "localhost") throw new Error("Choose localhost or Sepolia.");
  const settingsFile = sepolia ? "election.sepolia.json" : "election.local.json";
  const settingsPath = process.env.EXPO_VOTE_ELECTION || path.join(__dirname, settingsFile);
  const settings = JSON.parse(await readFile(settingsPath, "utf8"));
  const { candidateNames, opensInSeconds, durationSeconds, minParticipants, voters } = settings;
  const accounts = sepolia ? [] : await ethers.getSigners();
  const addresses = new Set();
  for (const voter of voters) {
    const value = !sepolia && typeof voter === "number" ? accounts[voter].address : voter;
    const address = ethers.getAddress(value);
    if (addresses.has(address)) throw new Error(`Duplicate voter in election settings: ${address}`);
    addresses.add(address);
  }
  const artifact = await artifacts.readArtifact("ExpoVote");
  const directory = path.join(__dirname, "..", "cache");
  const manifest = path.join(directory, sepolia ? "demo-sepolia-deployment.json" : "demo-deployment.json");
  const latest = await ethers.provider.getBlock("latest");
  const startTime = latest.timestamp + opensInSeconds;
  const endTime = startTime + durationSeconds;
  const args = [candidateNames, startTime, endTime, minParticipants];
  if (process.env.EXPO_VOTE_ACTION === "check") {
    const organizer = ethers.getAddress(settings.organizer);
    const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode);
    const request = await factory.getDeployTransaction(...args);
    console.log("Chain ID", (await ethers.provider.getNetwork()).chainId.toString(), "block", latest.number);
    console.log("Estimated deployment gas", (await ethers.provider.estimateGas({ ...request, from: organizer })).toString());
    for (const [index, address] of [organizer, ...addresses].entries()) {
      console.log(index === 0 ? "Organizer" : `Voter ${index}`, ethers.formatEther(await ethers.provider.getBalance(address)), "ETH");
    }
    return;
  }
  const [signer] = sepolia ? await ethers.getSigners() : accounts;
  if (sepolia && signer?.address !== ethers.getAddress(settings.organizer)) {
    throw new Error("SEPOLIA_DEPLOYER_KEY must belong to the configured organizer.");
  }
  let election;
  const previouslyHandled = new Set();
  if (process.env.EXPO_VOTE_ACTION === "register") {
    const { address, transactionHash } = JSON.parse(await readFile(manifest, "utf8"));
    election = await ethers.getContractAt("ExpoVote", address, signer);
    const creation = await ethers.provider.getTransactionReceipt(transactionHash);
    if (creation?.contractAddress !== address) throw new Error("Deployment receipt does not match the election.");
    const changes = await election.queryFilter(election.filters.EligibilityChanged(), creation.blockNumber, "latest");
    for (const change of changes) previouslyHandled.add(change.args.voter);
  } else {
    const factory = await ethers.getContractFactory("ExpoVote", signer);
    election = await factory.deploy(...args);
    console.log("Deployment transaction", election.deploymentTransaction().hash);
    await election.waitForDeployment();
    const deployment = {
      address: await election.getAddress(), chainId: network.config.chainId,
      abi: artifact.abi,
      transactionHash: election.deploymentTransaction().hash, constructorArgs: args,
    };
    console.log("ExpoVote contract", deployment.address);
    const temporary = `${manifest}.${process.pid}.tmp`;
    await mkdir(directory, { recursive: true });
    await writeFile(temporary, JSON.stringify(deployment, null, 2) + "\n");
    await rename(temporary, manifest);
    console.log("Voting opens", new Date(startTime * 1000).toISOString());
    console.log("Voting closes", new Date(endTime * 1000).toISOString());
  }
  let added = 0;
  for (const voter of addresses) {
    if (previouslyHandled.has(voter) || await election.eligible(voter)) continue;
    await (await election.setEligibility(voter, true)).wait();
    added++;
  }
  console.log("New voter registrations", added);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
