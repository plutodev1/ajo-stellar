/**
 * Deploy the Ajo contract to Stellar testnet and run a full circle through it, so
 * there are real transactions to point at rather than claims.
 *
 *   npm install && npm run deploy
 *
 * Everything here is testnet: accounts are created and funded by friendbot, and the
 * asset is testnet XLM. Nothing real is at stake.
 *
 * This uses the JavaScript SDK rather than the Stellar CLI, so the only thing you
 * need installed is Node.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  hash,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RPC_URL = "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const WASM = join(ROOT, "target/wasm32v1-none/release/ajo.wasm");
const CONTRIBUTION = 1_000_000_000n; // 100 XLM at 7 decimals
const EXPLORER = "https://stellar.expert/explorer/testnet";

const server = new rpc.Server(RPC_URL);
const steps = [];

const log = (s) => process.stdout.write(s + "\n");
const head = (s) => log(`\n\x1b[1m${s}\x1b[0m`);

const addr = (a) => nativeToScVal(a, { type: "address" });

/** Build, sign, submit, and wait for a transaction to make it into a ledger. */
async function submit(signer, operation, label) {
  const source = await server.getAccount(signer.publicKey());
  const built = new TransactionBuilder(source, {
    fee: (BigInt(BASE_FEE) * 1000n).toString(),
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(90)
    .build();

  let prepared;
  try {
    prepared = await server.prepareTransaction(built);
  } catch (e) {
    throw new Error(`${label}: simulation failed — ${e.message ?? e}`);
  }
  prepared.sign(signer);

  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`${label}: rejected — ${JSON.stringify(sent.errorResult)}`);
  }

  let result = await server.getTransaction(sent.hash);
  const deadline = Date.now() + 90_000;
  while (result.status === "NOT_FOUND" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    result = await server.getTransaction(sent.hash);
  }
  if (result.status !== "SUCCESS") {
    throw new Error(`${label}: failed — ${result.status} ${JSON.stringify(result.resultXdr)}`);
  }

  if (label) {
    steps.push({ label, hash: sent.hash });
    log(`  ${label.padEnd(24)} ${sent.hash}`);
  }
  return result;
}

async function fund(name) {
  const kp = Keypair.random();

  // Friendbot is a free public faucet and drops requests when it is busy.
  let funded = false;
  for (let i = 0; i < 5 && !funded; i++) {
    try {
      const res = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
      funded = res.ok || res.status === 400; // 400 = already funded
    } catch {
      /* network blip — try again */
    }
    if (!funded) await new Promise((r) => setTimeout(r, 2000));
  }
  if (!funded) throw new Error(`friendbot could not fund ${name} after 5 attempts`);

  // Friendbot returns before the RPC node has the new account, so wait for it to
  // actually show up rather than racing the next call.
  for (let i = 0; i < 20; i++) {
    try {
      await server.getAccount(kp.publicKey());
      log(`  ${name.padEnd(8)} ${kp.publicKey()}`);
      return kp;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error(`${name} was funded but never appeared on the RPC node`);
}

async function call(signer, contractId, method, ...args) {
  const contract = new Contract(contractId);
  return submit(signer, contract.call(method, ...args), `${method}`);
}

async function main() {
  head("1/6  Fund testnet accounts");
  const admin = await fund("admin");
  const ada = await fund("ada");
  const bola = await fund("bola");
  const chidi = await fund("chidi");

  head("2/6  Upload the contract wasm");
  const wasm = readFileSync(WASM);
  log(`  ${wasm.length} bytes`);
  await submit(admin, Operation.uploadContractWasm({ wasm }), "upload wasm");
  const wasmHash = hash(wasm);
  log(`  wasm hash ${wasmHash.toString("hex")}`);

  head("3/6  Create the contract instance");
  const created = await submit(
    admin,
    Operation.createCustomContract({
      address: new Address(admin.publicKey()),
      wasmHash,
      salt: hash(Buffer.from(`ajo-${Date.now()}`)),
    }),
    "deploy",
  );
  const contractId = scValToNative(created.returnValue);
  log(`  contract ${contractId}`);

  // Testnet XLM as a Soroban token. Any Stellar asset contract works here — point
  // this at the USDC SAC address to run the circle in dollars instead.
  const token = Asset.native().contractId(PASSPHRASE);
  log(`  token    ${token}  (native XLM)`);

  head("4/6  Open the circle");
  await call(
    admin,
    contractId,
    "initialize",
    addr(admin.publicKey()),
    addr(token),
    nativeToScVal("ChainConnect NG monthly", { type: "string" }),
    nativeToScVal(CONTRIBUTION, { type: "i128" }),
    nativeToScVal(3, { type: "u32" }),
  );

  head("5/6  Three members join, then it starts");
  for (const [name, kp] of [["ada", ada], ["bola", bola], ["chidi", chidi]]) {
    await call(kp, contractId, "join", addr(kp.publicKey()));
  }
  await call(admin, contractId, "start");

  head("6/6  Run round 1 end to end");
  for (const kp of [ada, bola, chidi]) {
    await call(kp, contractId, "contribute", addr(kp.publicKey()));
  }
  const paid = await call(admin, contractId, "payout");
  log(`  pot went to ${scValToNative(paid.returnValue)}`);

  head("7/7  Seed the circle chat");
  // Chat is member-only and enforced on-chain, so these have to come from the
  // members themselves. Round 2 is open and unfunded, which is exactly when a real
  // circle starts chasing each other.
  const chat = [
    [ada, "Thank you all 🙏 school fees are sorted. I'll still pay my own every round."],
    [bola, "Collected cleanly, no wahala. Round 2 is open — I'm next."],
    [chidi, "Paying mine tonight when I get home."],
  ];
  for (const [kp, text] of chat) {
    await submit(
      kp,
      new Contract(contractId).call("say", addr(kp.publicKey()), nativeToScVal(text, { type: "string" })),
      "say",
    );
  }

  // --- write the results out ------------------------------------------------

  mkdirSync(join(ROOT, ".stellar"), { recursive: true });
  writeFileSync(
    join(ROOT, ".stellar/deployment.json"),
    JSON.stringify(
      {
        network: "testnet",
        contractId,
        token,
        admin: admin.publicKey(),
        members: { ada: ada.publicKey(), bola: bola.publicKey(), chidi: chidi.publicKey() },
        contribution: CONTRIBUTION.toString(),
        steps,
        deployedAt: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
  );

  writeFileSync(
    join(ROOT, "web/.env"),
    [
      `VITE_CONTRACT_ID=${contractId}`,
      `VITE_READ_SOURCE=${admin.publicKey()}`,
      `VITE_ASSET_CODE=XLM`,
      "",
    ].join("\n"),
  );

  head("Done");
  log(`  contract  ${contractId}`);
  log(`  explorer  ${EXPLORER}/contract/${contractId}`);
  log(`  wrote web/.env and .stellar/deployment.json`);
}

main().catch((e) => {
  console.error("\n\x1b[31mDeploy failed:\x1b[0m", e.message ?? e);
  process.exit(1);
});
