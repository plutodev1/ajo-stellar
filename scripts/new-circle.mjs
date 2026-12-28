/**
 * Start a new circle from the already-uploaded contract wasm.
 *
 *   npm run new-circle -- "Circle name" <contribution-in-XLM> <places>
 *
 * This deliberately mirrors what the web app's "Start a circle" button does:
 * a `create_contract` against the existing wasm hash, then `initialize`. No
 * upload, no factory contract. Running it here is how that browser path gets
 * tested without a wallet in the loop.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const server = new rpc.Server("https://soroban-testnet.stellar.org");
const PASSPHRASE = Networks.TESTNET;
const DECIMALS = 7;

// Must match web/src/config.js.
const WASM_HASH = "aa2fa4bd97698d1c9ede9dbced55117f8ae06592b8f172786e36586c8f762749";
const TOKEN = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

const hexToBytes = (hex) =>
  Uint8Array.from(hex.match(/.{1,2}/g).map((b) => parseInt(b, 16)));

const [, , nameArg, amountArg, placesArg] = process.argv;
const name = nameArg ?? "Open circle — come and join";
const perRound = Number(amountArg ?? 10);
const places = Number(placesArg ?? 4);

async function send(signer, operation, label) {
  const source = await server.getAccount(signer.publicKey());
  const built = new TransactionBuilder(source, {
    fee: (BigInt(BASE_FEE) * 1000n).toString(),
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(90)
    .build();

  const prepared = await server.prepareTransaction(built);
  prepared.sign(signer);

  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") {
    throw new Error(`${label}: ${JSON.stringify(sent.errorResult)}`);
  }

  let result = await server.getTransaction(sent.hash);
  const deadline = Date.now() + 90_000;
  while (result.status === "NOT_FOUND" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    result = await server.getTransaction(sent.hash);
  }
  if (result.status !== "SUCCESS") throw new Error(`${label}: ${result.status}`);

  console.log(`  ${label.padEnd(12)} ${sent.hash}`);
  return result.returnValue ? scValToNative(result.returnValue) : null;
}

async function fundedKeypair() {
  const kp = Keypair.random();
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
      if (res.ok || res.status === 400) break;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  for (let i = 0; i < 20; i++) {
    try {
      await server.getAccount(kp.publicKey());
      return kp;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw new Error("friendbot never funded the account");
}

console.log(`\nStarting "${name}" — ${perRound} XLM each, ${places} places\n`);

const admin = await fundedKeypair();
console.log(`  admin        ${admin.publicKey()}`);

const contractId = await send(
  admin,
  Operation.createCustomContract({
    address: new Address(admin.publicKey()),
    wasmHash: hexToBytes(WASM_HASH),
    salt: crypto.getRandomValues(new Uint8Array(32)),
  }),
  "create",
);

await send(
  admin,
  new Contract(contractId).call(
    "initialize",
    nativeToScVal(admin.publicKey(), { type: "address" }),
    nativeToScVal(TOKEN, { type: "address" }),
    nativeToScVal(name, { type: "string" }),
    nativeToScVal(BigInt(Math.round(perRound * 10 ** DECIMALS)), { type: "i128" }),
    nativeToScVal(places, { type: "u32" }),
  ),
  "initialize",
);

// The admin deliberately does NOT join.
//
// A demo circle whose admin is a throwaway key is a trap: that member can never
// contribute, so the circle stalls the moment it starts. Leaving every place free
// means one person with two wallet accounts can play both members and take the
// circle all the way through join, start, pay and payout.
if (process.argv.includes("--admin-joins")) {
  await send(
    admin,
    new Contract(contractId).call(
      "join",
      nativeToScVal(admin.publicKey(), { type: "address" }),
    ),
    "admin joins",
  );
}

console.log(`\n  contract     ${contractId}`);
console.log(`  open at      #c=${contractId}`);
console.log(`  explorer     https://stellar.expert/explorer/testnet/contract/${contractId}\n`);

// Record it next to the main deployment so the README can cite it.
const path = join(ROOT, ".stellar/open-circle.json");
writeFileSync(
  path,
  JSON.stringify(
    { contractId, admin: admin.publicKey(), name, perRound, places, createdAt: new Date().toISOString() },
    null,
    2,
  ) + "\n",
);
console.log(`  wrote ${path}\n`);
