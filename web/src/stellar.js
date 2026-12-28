import {
  Address,
  BASE_FEE,
  Contract,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import {
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import {
  NETWORK_PASSPHRASE,
  READ_ONLY_SOURCE,
  RPC_URL,
  TOKEN,
  WASM_HASH,
} from "./config.js";

const server = new rpc.Server(RPC_URL);

export const addr = (a) => nativeToScVal(a, { type: "address" });
export const u32 = (n) => nativeToScVal(n, { type: "u32" });
export const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
export const str = (s) => nativeToScVal(s, { type: "string" });

const hexToBytes = (hex) =>
  Uint8Array.from(hex.match(/.{1,2}/g).map((b) => parseInt(b, 16)));

// --- reading ---------------------------------------------------------------

/// Read contract state by simulating a call. Nothing is signed or submitted.
export async function view(contractId, method, ...args) {
  const source = await server.getAccount(READ_ONLY_SOURCE);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(readableError(sim.error));
  return scValToNative(sim.result.retval);
}

/// Does this contract id look like one of our circles?
export async function isCircle(contractId) {
  try {
    await view(contractId, "circle");
    return true;
  } catch {
    return false;
  }
}

// --- writing ---------------------------------------------------------------

/// Build, sign with the wallet, submit, and wait for the result.
async function send(caller, operation, timeoutSeconds = 60) {
  const source = await server.getAccount(caller);
  const built = new TransactionBuilder(source, {
    fee: (BigInt(BASE_FEE) * 1000n).toString(),
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(timeoutSeconds)
    .build();

  let prepared;
  try {
    prepared = await server.prepareTransaction(built);
  } catch (e) {
    throw new Error(readableError(e.message ?? String(e)));
  }

  const { signedTxXdr, error } = await signTransaction(prepared.toXDR(), {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: caller,
  });
  if (error) throw new Error(readableError(error.message ?? String(error)));

  const sent = await server.sendTransaction(
    TransactionBuilder.fromXDR(signedTxXdr, NETWORK_PASSPHRASE),
  );
  if (sent.status === "ERROR") {
    throw new Error(readableError(JSON.stringify(sent.errorResult)));
  }

  let result = await server.getTransaction(sent.hash);
  const deadline = Date.now() + 60_000;
  while (result.status === "NOT_FOUND" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    result = await server.getTransaction(sent.hash);
  }
  if (result.status !== "SUCCESS") {
    throw new Error(readableError(result.status));
  }

  return {
    hash: sent.hash,
    value: result.returnValue ? scValToNative(result.returnValue) : null,
  };
}

export async function invoke(contractId, method, ...args) {
  const caller = await connect();
  return send(caller, new Contract(contractId).call(method, ...args));
}

/// Start a brand new circle.
///
/// The contract wasm is already on testnet, so this is a `create_contract`
/// against its hash followed by `initialize` — two signatures from the person
/// making the circle, and no factory contract in between. The circle belongs to
/// whoever created it; this app never holds a key.
export async function createCircle({ name, contribution, maxMembers }) {
  const caller = await connect();

  const salt = crypto.getRandomValues(new Uint8Array(32));
  const created = await send(
    caller,
    Operation.createCustomContract({
      address: new Address(caller),
      wasmHash: hexToBytes(WASM_HASH),
      salt,
    }),
  );
  const contractId = created.value;
  if (!contractId) throw new Error("The circle was created but gave back no address.");

  await send(
    caller,
    new Contract(contractId).call(
      "initialize",
      addr(caller),
      addr(TOKEN),
      str(name),
      i128(contribution),
      u32(maxMembers),
    ),
  );

  return contractId;
}

// --- chat ------------------------------------------------------------------

/// soroban-rpc will not scan more than 10,000 ledgers in one `getEvents` call,
/// and — the part that bites — it answers an over-wide range with an empty
/// result rather than an error. Staying under the cap is the difference between
/// reading the chat and silently showing none.
const MAX_EVENT_SPAN = 9_500;
const MAX_WINDOWS = 16;

export async function readMessages(contractId, { limit = 200 } = {}) {
  const [{ sequence }, health] = await Promise.all([
    server.getLatestLedger(),
    server.getHealth().catch(() => null),
  ]);
  const oldest = Math.max(1, health?.oldestLedger ?? sequence - MAX_EVENT_SPAN);

  const ranges = [];
  for (let end = sequence; end > oldest && ranges.length < MAX_WINDOWS; end -= MAX_EVENT_SPAN) {
    ranges.push(Math.max(oldest, end - MAX_EVENT_SPAN));
  }

  const pages = await Promise.all(
    ranges.map((startLedger) =>
      server
        .getEvents({
          startLedger,
          filters: [
            {
              type: "contract",
              contractIds: [contractId],
              // Topic 0 is the event name; topic 1 is the member who spoke.
              topics: [[nativeToScVal("message", { type: "symbol" }).toXDR("base64"), "*"]],
            },
          ],
          limit,
        })
        .then((r) => r.events)
        .catch(() => []),
    ),
  );

  const seen = new Set();
  return pages
    .flat()
    .filter((e) => e.inSuccessfulContractCall !== false)
    .filter((e) => (seen.has(e.id) ? false : seen.add(e.id)))
    .map(decodeMessage)
    .filter(Boolean)
    .sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

function decodeMessage(event) {
  try {
    const body = scValToNative(event.value) ?? {};
    return {
      member: scValToNative(event.topic[1]),
      round: Number(body.round ?? 0),
      text: String(body.text ?? ""),
      at: event.ledgerClosedAt ? new Date(event.ledgerClosedAt) : null,
      txHash: event.txHash,
    };
  } catch {
    // One malformed event should not take the whole conversation down.
    return null;
  }
}

// --- wallet ----------------------------------------------------------------

export async function connect() {
  const { isConnected: has } = await isConnected();
  if (!has) {
    throw new Error(
      "No Stellar wallet found. Install Freighter (freighter.app), switch it to Testnet, and reload.",
    );
  }
  const access = await requestAccess();
  if (access.error) throw new Error(access.error);
  return access.address;
}

/// Best-effort "is a wallet already unlocked for us?" check, used on first paint.
/// With no wallet extension installed there is nothing to answer, and the call
/// can hang rather than reject — so it races a timeout. Reading needs no wallet.
export async function connectedAddress({ timeoutMs = 2500 } = {}) {
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs));
  const probe = (async () => {
    try {
      const { isConnected: has } = await isConnected();
      if (!has) return null;
      const access = await requestAccess();
      return access.error ? null : access.address;
    } catch {
      return null;
    }
  })();
  return Promise.race([probe, timeout]);
}

/// What the connected wallet holds of the circle's asset.
export async function balanceOf(who) {
  try {
    return await view(TOKEN, "balance", addr(who));
  } catch {
    return null;
  }
}

// --- errors ----------------------------------------------------------------

/// Map the contract's numeric error codes back to sentences. Soroban surfaces
/// these as `Error(Contract, #N)` inside a wall of XDR.
const CONTRACT_ERRORS = {
  1: "This circle has already been set up.",
  2: "This circle has not been set up yet.",
  3: "The circle is no longer open — it has already started.",
  4: "The circle is not running right now.",
  5: "You have already joined this circle.",
  6: "This circle is full.",
  7: "You are not a member of this circle.",
  8: "You have already paid this round.",
  9: "The round is not fully funded yet — someone still owes.",
  10: "A circle needs at least two members.",
  11: "The contribution must be greater than zero.",
  12: "A circle must have between 2 and 20 places.",
  13: "A message must say something, and stay under 280 characters.",
};

function readableError(raw) {
  const text = String(raw);
  const code = text.match(/Error\(Contract,\s*#(\d+)\)/);
  if (code && CONTRACT_ERRORS[code[1]]) return CONTRACT_ERRORS[code[1]];
  if (/insufficient balance|balance is not sufficient|#10\b/i.test(text)) {
    return "Not enough testnet XLM in your wallet. Fund it at friendbot.stellar.org.";
  }
  if (/trustline|trust line/i.test(text)) {
    return "Your wallet does not hold this asset yet.";
  }
  if (/User declined|denied|rejected/i.test(text)) {
    return "You cancelled the signature.";
  }
  return text;
}
