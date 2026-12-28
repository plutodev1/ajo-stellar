/**
 * Read the deployed circle back off the network, so the README's claims can be
 * checked rather than taken on faith.
 *
 *   npm run verify
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const d = JSON.parse(readFileSync(join(ROOT, ".stellar/deployment.json"), "utf8"));
const server = new rpc.Server("https://soroban-testnet.stellar.org");

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const xlm = (v) => `${(Number(v) / 1e7).toLocaleString()} XLM`;

/** Simulation needs a source account; retry briefly since the RPC can lag a ledger. */
async function source() {
  for (let i = 0; i < 6; i++) {
    try {
      return await server.getAccount(d.admin);
    } catch (e) {
      if (i === 5) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

const src = await source();

async function view(contractId, method, ...args) {
  const tx = new TransactionBuilder(src, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result.retval);
}

const circle = await view(d.contractId, "circle");
const order = await view(d.contractId, "payout_order");
// `State` has explicit discriminants, so it arrives as a number, not a tagged variant.
const STATES = ["Open", "Active", "Complete"];
const state = STATES[Number(circle.state)] ?? circle.state;

console.log(`\ncontract   ${d.contractId}`);
console.log(`name       ${circle.name}`);
console.log(`state      ${state}`);
console.log(`round      ${circle.round} of ${order.length}`);
console.log(`each pays  ${xlm(circle.contribution)}`);
console.log(`pot        ${xlm(await view(d.contractId, "pot"))}`);
console.log(`\npayout order`);
order.forEach((m, i) => {
  const who = Object.entries(d.members).find(([, v]) => v === m)?.[0] ?? "?";
  const collected = i + 1 < circle.round ? "  ← already collected" : "";
  console.log(`  ${i + 1}. ${who.padEnd(6)} ${short(m)}${collected}`);
});

console.log(`\nround funding`);
for (let r = 1; r <= order.length; r++) {
  const n = await view(d.contractId, "funded_count", nativeToScVal(r, { type: "u32" }));
  console.log(`  round ${r}: ${n}/${order.length} paid`);
}

const held = await view(d.token, "balance", nativeToScVal(d.contractId, { type: "address" }));
console.log(`\ncontract holds ${xlm(held)} — a released pot should leave nothing behind`);
if (held !== 0n) console.log("  (non-zero: a round is part-funded)");
console.log();
