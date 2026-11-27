import { BrowserProvider, Contract, JsonRpcProvider, toQuantity } from "/ethers.js";

const phase = { pending: 0, voting: 1, awaitingFinalization: 2, finalized: 3 };
const phaseLabels = ["Voting opens soon", "Voting is open", "Voting has closed", "Results are final"];
const wallet = window.ethereum;
const elements = {
  walletButton: document.querySelector("#wallet-button"),
  networkName: document.querySelector(".network-name"),
  phase: document.querySelector("#phase"),
  phaseDetail: document.querySelector("#phase-detail"),
  loadError: document.querySelector("#load-error"),
  election: document.querySelector("#election"),
  works: document.querySelector("#works"),
  selectionCount: document.querySelector("#selection-count"),
  ballotForm: document.querySelector("#ballot-form"),
  ballotNote: document.querySelector("#ballot-note"),
  voteButton: document.querySelector("#vote-button"),
  resultsTitle: document.querySelector("#results-title"),
  participation: document.querySelector("#participation"),
  resultSummary: document.querySelector("#result-summary"),
  tally: document.querySelector("#tally"),
  finalizeButton: document.querySelector("#finalize-button"),
  feedback: document.querySelector("#feedback"),
};
const selected = new Set();
const works = [];
let provider;
let network;
let election;
let account = null;
let walletChain;
let snapshot;
let busy = false;
let refreshSequence = 0;
let lastConfirmedBlock = 0;

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createWork(name, id) {
  const card = node("label", "work");
  card.dataset.tone = id % 3;
  const art = node("span", "work-art");
  art.setAttribute("aria-hidden", "true");
  const title = node("span", "work-label");
  const input = node("input");
  input.type = "checkbox";
  input.disabled = true;
  input.addEventListener("change", () => {
    if (input.checked) selected.add(id);
    else selected.delete(id);
    render();
  });
  title.append(node("span", null, name), input);
  card.append(art, title);
  elements.works.append(card);

  const tallyItem = node("li");
  const tallyLine = node("div", "tally-line");
  const workTitle = node("span", "tally-work");
  const winner = node("span", "winner", "Winner");
  winner.hidden = true;
  const count = node("span", "tally-number", "0 votes");
  const bar = node("progress");
  bar.value = 0;
  bar.setAttribute("aria-label", `${name} votes`);
  workTitle.append(node("span", "tally-name", name), winner);
  tallyLine.append(workTitle, count);
  tallyItem.append(tallyLine, bar);
  elements.tally.append(tallyItem);
  works.push({ input, winner, count, bar });
}

function feedback(message, error = false) {
  elements.feedback.textContent = message;
  elements.feedback.hidden = !message;
  elements.feedback.dataset.error = error;
}

function ballotMessage() {
  if (!snapshot) return "";
  if (account && walletChain !== network.chainId) return `Switch your wallet to ${network.name}.`;
  if (snapshot.hasVoted) return "Your vote is recorded.";
  if (snapshot.phase === phase.pending) return "You can vote when the exhibition opens.";
  if (snapshot.phase !== phase.voting) return "Voting has closed.";
  if (!account) return "Connect a wallet to cast your vote.";
  if (!snapshot.eligible) return "This wallet is not registered to vote.";
  return "Your wallet can submit one public ballot.";
}

function formatTime(seconds) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
    .format(Number(seconds) * 1000);
}

function render() {
  const correctChain = account && walletChain === network?.chainId;
  elements.walletButton.disabled = !network || busy || Boolean(correctChain);
  if (correctChain) {
    elements.walletButton.textContent = `${account.slice(0, 6)}…${account.slice(-4)}`;
    elements.walletButton.title = account;
  } else {
    elements.walletButton.textContent = account ? `Switch to ${network.name}` : "Connect wallet";
    elements.walletButton.removeAttribute("title");
  }

  const canVote = !busy && correctChain && snapshot?.phase === phase.voting
    && snapshot.eligible && !snapshot.hasVoted;
  const awaitingFinalization = snapshot?.phase === phase.awaitingFinalization;
  const limitReached = selected.size >= 3;
  elements.selectionCount.textContent = `${selected.size} of 3 selected`;
  elements.ballotNote.textContent = ballotMessage();
  elements.voteButton.disabled = !canVote || selected.size === 0;
  elements.finalizeButton.hidden = !awaitingFinalization;
  elements.finalizeButton.disabled = !correctChain || busy;
  elements.election.hidden = !snapshot;
  for (const [id, work] of works.entries()) {
    work.input.checked = selected.has(id);
    work.input.disabled = !canVote || (limitReached && !work.input.checked);
  }

  if (!snapshot) return;
  const currentPhase = snapshot.phase;
  const final = currentPhase === phase.finalized;
  elements.phase.textContent = phaseLabels[currentPhase];
  elements.phase.parentElement.dataset.phase = currentPhase;
  const dates = [
    `Opens ${formatTime(snapshot.startTime)}`,
    `Closes ${formatTime(snapshot.endTime)}`,
    "A connected wallet can finalize the award.",
    `The result is recorded on ${network.name}.`,
  ];
  elements.phaseDetail.textContent = dates[currentPhase];
  elements.resultsTitle.textContent = final ? "Final results" : "Live results";
  elements.participation.textContent = `${snapshot.participants} ${snapshot.participants === 1 ? "voter" : "voters"}`;
  elements.resultSummary.dataset.final = final;
  if (final) {
    const outcomes = [
      "No award. The minimum turnout was not reached.",
      "The highest-scoring work wins the award.",
      "The highest-scoring works share the award.",
    ];
    elements.resultSummary.textContent = outcomes[Math.min(2, snapshot.winners.size)];
  } else {
    elements.resultSummary.textContent = `${snapshot.minimum} voters needed for an award.`;
  }
  for (const [id, work] of works.entries()) {
    const votes = snapshot.tallies[id];
    work.count.textContent = `${votes} ${votes === 1 ? "vote" : "votes"}`;
    work.bar.max = Math.max(1, snapshot.participants);
    work.bar.value = votes;
    work.winner.hidden = !snapshot.winners.has(id);
  }
}

async function refresh() {
  const sequence = ++refreshSequence;
  const voter = account;
  const at = { blockTag: Math.max(lastConfirmedBlock, await provider.getBlockNumber()) };
  const [stage, startTime, endTime, participants, minimum, winnerIds, eligible, hasVoted, ...candidates] =
    await Promise.all([
      election.phase(at),
      election.startTime(at),
      election.endTime(at),
      election.participantCount(at),
      election.minParticipants(at),
      election.getWinnerIds(at),
      voter ? election.eligible(voter, at) : false,
      voter ? election.hasVoted(voter, at) : false,
      ...works.map((_, id) => election.candidates(id, at)),
    ]);

  if (sequence !== refreshSequence) return;
  snapshot = {
    phase: Number(stage), startTime, endTime, participants: Number(participants), minimum: minimum.toString(),
    winners: new Set(winnerIds.map(Number)), eligible, hasVoted,
    tallies: candidates.map((candidate) => Number(candidate.votes)),
  };
  elements.loadError.hidden = true;
  render();
}

function showReadError(error) {
  snapshot = null;
  elements.phase.textContent = "Election unavailable";
  elements.phase.parentElement.removeAttribute("data-phase");
  elements.phaseDetail.textContent = "";
  elements.loadError.textContent = error.shortMessage || error.message;
  elements.loadError.hidden = false;
  render();
}

async function poll() {
  try {
    await refresh();
  } catch (error) {
    showReadError(error);
  }
  setTimeout(poll, network.chainId === 31337 ? 2000 : 12000);
}

async function syncWallet() {
  const [accounts, chain] = await Promise.all([
    wallet.request({ method: "eth_accounts" }),
    wallet.request({ method: "eth_chainId" }),
  ]);
  const next = accounts[0] || null;
  const nextChain = Number(chain);
  if (account !== next || walletChain !== nextChain) {
    selected.clear();
    if (snapshot) {
      snapshot.eligible = false;
      snapshot.hasVoted = false;
    }
  }
  account = next;
  walletChain = nextChain;
  render();
  if (election) await refresh();
}

async function connectWallet() {
  if (!wallet) throw new Error("Open this page in a browser with MetaMask installed.");
  if (!account) await wallet.request({ method: "eth_requestAccounts" });
  else await wallet.request({
    method: "wallet_switchEthereumChain",
    params: [{ chainId: toQuantity(network.chainId) }],
  });
  await syncWallet();
}

async function act(action, anchor) {
  if (busy) return;
  busy = true;
  anchor.after(elements.feedback);
  feedback("");
  render();
  try {
    await action();
  } catch (error) {
    feedback(error.shortMessage || error.message, true);
  } finally {
    busy = false;
    render();
  }
}

async function send(method, args, prompt, confirmation) {
  const signingProvider = new BrowserProvider(wallet, network.chainId);
  await signingProvider.getNetwork();
  const signer = await signingProvider.getSigner(account);
  feedback(prompt);
  const transaction = await election.connect(signer)[method](...args);
  feedback("Waiting for confirmation…");
  const receipt = await transaction.wait();
  lastConfirmedBlock = receipt.blockNumber;
  selected.clear();
  elements.loadError.after(elements.feedback);
  feedback(`${confirmation} Transaction: ${receipt.hash}`);
  await refresh().catch(showReadError);
}

async function start() {
  const config = await fetch("/network.json");
  if (!config.ok) throw new Error(`Could not read network configuration (HTTP ${config.status}).`);
  network = await config.json();
  elements.networkName.textContent = network.name;
  provider = new JsonRpcProvider(network.rpcUrl, network.chainId);
  await provider.getNetwork();
  if (wallet) {
    const onWalletChange = () => syncWallet().catch(showReadError);
    wallet.on("accountsChanged", onWalletChange);
    wallet.on("chainChanged", onWalletChange);
    await onWalletChange();
  }
  const response = await fetch("/deployment.json");
  if (response.status === 404) {
    elements.phase.textContent = "Awaiting deployment";
    elements.phaseDetail.textContent = `No ExpoVote contract is configured for ${network.name}.`;
    render();
    return;
  }
  if (!response.ok) throw new Error(`Could not read deployment (HTTP ${response.status}).`);
  const deployment = await response.json();
  if (deployment.chainId !== network.chainId) throw new Error(`Deployment does not match ${network.name}.`);
  if (await provider.getCode(deployment.address) === "0x") {
    throw new Error(`No contract exists at ${deployment.address} on ${network.name}.`);
  }
  election = new Contract(deployment.address, deployment.abi, provider);
  const candidateCount = Number(await election.candidateCount());
  const candidates = await Promise.all(Array.from({ length: candidateCount }, (_, id) => election.candidates(id)));
  candidates.forEach((candidate, id) => createWork(candidate.name, id));
  await refresh();
  setTimeout(poll, network.chainId === 31337 ? 2000 : 12000);
}

elements.walletButton.addEventListener("click", () => act(connectWallet, elements.loadError));
elements.ballotForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (elements.voteButton.disabled) return;
  act(() => send("vote", [[...selected]], "Confirm the ballot in your wallet.", "Vote recorded."), elements.ballotNote.parentElement);
});
elements.finalizeButton.addEventListener("click", () => {
  if (elements.finalizeButton.disabled) return;
  act(() => send("finalize", [], "Confirm finalization in your wallet.", "Award finalized."), elements.finalizeButton);
});
start().catch(showReadError);
