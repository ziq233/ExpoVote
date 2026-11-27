const { readFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const path = require("node:path");

const root = path.join(__dirname, "..");
const network = process.argv[2] || "localhost";
if (network !== "localhost" && network !== "sepolia") throw new Error("Choose localhost or sepolia.");
const { chainId, url } = require("hardhat").config.networks[network];
const sepolia = network === "sepolia";
const localOrigin = "http://127.0.0.1:5173";
const networkInfo = JSON.stringify({ name: sepolia ? "Sepolia" : "Hardhat Local", chainId, rpcUrl: sepolia ? localOrigin + "/rpc" : url });
const readMethods = new Set(["eth_chainId", "eth_blockNumber", "eth_getCode", "eth_call"]);
const latest = process.argv.includes("--latest");
const sepoliaManifest = latest ? "cache/demo-sepolia-deployment.json" : "deployments/sepolia.json";
const manifest = sepolia ? sepoliaManifest : "cache/demo-deployment.json";
const routes = new Map([
  ["/", ["demo/index.html", "text/html; charset=utf-8"]],
  ["/style.css", ["demo/style.css", "text/css; charset=utf-8"]],
  ["/app.js", ["demo/app.js", "text/javascript; charset=utf-8"]],
  ["/ethers.js", ["node_modules/ethers/dist/ethers.min.js", "text/javascript; charset=utf-8"]],
  ["/deployment.json", [manifest, "application/json; charset=utf-8"]],
]);

createServer(async (request, response) => {
  const pathname = new URL(request.url, "http://127.0.0.1").pathname;
  if (sepolia && pathname === "/rpc" && request.method === "POST") {
    if (request.headers.host !== "127.0.0.1:5173" || (request.headers.origin && request.headers.origin !== localOrigin)) {
      response.writeHead(403).end("Local demo only");
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    let calls;
    try {
      calls = JSON.parse(body);
    } catch {
      response.writeHead(400).end("Invalid JSON");
      return;
    }
    if (![].concat(calls).every(call => readMethods.has(call?.method))) {
      response.writeHead(403).end("Only election reads are supported");
      return;
    }
    try {
      const upstream = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const result = await upstream.text();
      response.writeHead(upstream.status, { "Content-Type": upstream.headers.get("Content-Type") || "text/plain", "Cache-Control": "no-store" }).end(result);
    } catch (error) {
      response.writeHead(502).end(error.cause?.message || error.message);
    }
    return;
  }
  if (pathname === "/network.json") {
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(networkInfo);
    return;
  }
  const route = routes.get(pathname);
  if (!route) {
    response.writeHead(404).end("Not found");
    return;
  }

  const [file, contentType] = route;
  try {
    const body = await readFile(path.join(root, file));
    response.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" }).end(body);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404).end("File not found");
      return;
    }
    console.error(error);
    response.writeHead(500).end("Could not read file");
  }
}).listen(5173, "127.0.0.1", () => console.log("ExpoVote demo http://127.0.0.1:5173"));
