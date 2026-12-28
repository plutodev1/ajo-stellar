import {
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
} from "@stellar/stellar-sdk";
import {
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";
import {
  CONTRACT_ID,
  NETWORK_PASSPHRASE,
  RPC_URL,
  READ_ONLY_SOURCE,
} from "./config.js";

const server = new rpc.Server(RPC_URL);
const contract = new Contract(CONTRACT_ID);

export const addr = (a) => nativeToScVal(a, { type: "address" });
export const u32 = (n) => nativeToScVal(n, { type: "u32" });
export const str = (s) => nativeToScVal(s, { type: "string" });

/// soroban-rpc will not scan more than 10,000 ledgers in one `getEvents` call, and
/// — the part that bites — it answers an over-wide range with an empty result
/// rather than an error. Staying under the cap is therefore not an optimisation;
/// it is the difference between reading the chat and silently showing none.
const MAX_EVENT_SPAN = 9_500;

/// How far back to look in total. The node keeps about a week of events; there is
/// no point asking for more than it has.
const MAX_WINDOWS = 16;

/// Read circle chat.
///
/// Messages are contract events, not contract state — there is no `get_messages`
/// to call, and nothing is stored on the ledger. The cost is that history only
/// lasts as long as the network retains events (about a week on testnet), and that
/// reading it means walking backwards a window at a time.
export async function readMessages({ limit = 200 } = {}) {
  const [{ sequence }, health] = await Promise.all([
    server.getLatestLedger(),
    server.getHealth().catch(() => null),
  ]);
  const oldest = Math.max(1, health?.oldestLedger ?? sequence - MAX_EVENT_SPAN);

  // Build the ranges newest-first so the most recent chat arrives first.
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
              contractIds: [CONTRACT_ID],
              // Topic 0 is the event name; topic 1 is the member who spoke.
              topics: [[str_symbol("message"), "*"]],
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

function str_symbol(name) {
  return nativeToScVal(name, { type: "symbol" }).toXDR("base64");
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

/// Read contract state by simulating a call. Nothing is signed or submitted.
export async function view(method, ...args) {
  const source = await server.getAccount(READ_ONLY_SOURCE);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(readableError(sim.error));
  }
  return scValToNative(sim.result.retval);
}

/// Build, sign with Freighter, submit, and wait for the result.
export async function invoke(method, ...args) {
  const caller = await connect();

  const source = await server.getAccount(caller);
  const built = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  // prepareTransaction simulates, then folds the resulting authorisation entries
  // and resource footprint back into the transaction.
  let prepared;
  try {
    prepared = await server.prepareTransaction(built);
  } catch (e) {
    throw new Error(readableError(e.message ?? String(e)));
  }

  const { signedTxXdr } = await signTransaction(prepared.toXDR(), {
    networkPassphrase: NETWORK_PASSPHRASE,
    address: caller,
  });

  const sent = await server.sendTransaction(
    TransactionBuilder.fromXDR(signedTxXdr, NETWORK_PASSPHRASE),
  );
  if (sent.status === "ERROR") {
    throw new Error(readableError(JSON.stringify(sent.errorResult)));
  }

  // Poll until the ledger closes on it.
  let result = await server.getTransaction(sent.hash);
  const deadline = Date.now() + 45_000;
  while (result.status === "NOT_FOUND" && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1200));
    result = await server.getTransaction(sent.hash);
  }

  if (result.status !== "SUCCESS") {
    throw new Error(readableError(result.resultXdr?.toXDR?.("base64") ?? result.status));
  }
  return { hash: sent.hash, value: result.returnValue ? scValToNative(result.returnValue) : null };
}

export async function connect() {
  const { isConnected: has } = await isConnected();
  if (!has) {
    throw new Error(
      "No Stellar wallet found. Install Freighter (freighter.app) and switch it to Testnet.",
    );
  }
  const access = await requestAccess();
  if (access.error) throw new Error(access.error);
  return access.address;
}

/// Best-effort "is a wallet already unlocked for us?" check, used on first paint.
///
/// This must never block the page. With no wallet extension installed there is
/// nothing on the other end to answer, and the call can hang indefinitely rather
/// than reject — so it races a timeout. Reading the book needs no wallet at all.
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

/// Map the contract's numeric error codes back to the sentences in the README.
/// Soroban surfaces these as `Error(Contract, #N)` inside a wall of XDR.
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
};

function readableError(raw) {
  const text = String(raw);
  const code = text.match(/Error\(Contract,\s*#(\d+)\)/);
  if (code && CONTRACT_ERRORS[code[1]]) return CONTRACT_ERRORS[code[1]];
  if (/insufficient balance|balance is not sufficient/i.test(text)) {
    return "Not enough balance in your wallet to pay this round.";
  }
  if (/trustline|trust line/i.test(text)) {
    return "Your wallet does not hold this asset yet.";
  }
  return text;
}
