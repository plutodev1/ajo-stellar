import "./style.css";
import { addr, connectedAddress, invoke, readMessages, str, u32, view } from "./stellar.js";
import { ASSET_CODE, CONTRACT_ID, DECIMALS, EXPLORER } from "./config.js";

const app = document.querySelector("#app");

// The contract's `State` enum has explicit discriminants, so it comes back over the
// wire as a plain number rather than a tagged variant. Normalise it to a name.
const STATES = ["Open", "Active", "Complete"];
const STATE_LABEL = { Open: "Taking names", Active: "Running", Complete: "Finished" };

function stateName(raw) {
  if (typeof raw === "number" || typeof raw === "bigint") return STATES[Number(raw)] ?? "Open";
  if (raw && typeof raw === "object") return Object.keys(raw)[0] ?? "Open";
  return String(raw ?? "Open");
}

let me = null;

const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const amount = (raw) =>
  (Number(raw) / 10 ** DECIMALS).toLocaleString(undefined, {
    maximumFractionDigits: 4,
  });

async function load() {
  if (!CONTRACT_ID) {
    return fail(
      "No contract id configured. Set VITE_CONTRACT_ID in web/.env — see the README.",
    );
  }

  const circle = await view("circle");
  const members = await view("payout_order");

  // Which members have paid the round that is currently open.
  const round = circle.round;
  const paid = {};
  if (round > 0) {
    await Promise.all(
      members.map(async (m) => {
        paid[m] = await view("has_contributed", u32(round), addr(m));
      }),
    );
  }

  // Reading chat means walking back through a week of ledgers a window at a time,
  // which is far slower than reading state. Put the book on screen first and let
  // the conversation arrive after; if it never does, the book is still there.
  render(circle, members, paid, undefined);

  const messages = await readMessages().catch(() => null);
  render(circle, members, paid, messages);
}

function render(circle, members, paid, messages) {
  const state = stateName(circle.state);
  const pot = BigInt(circle.contribution) * BigInt(members.length);
  const recipient = state === "Active" ? members[circle.round - 1] : null;
  const isMember = me && members.includes(me);
  const fullyFunded =
    state === "Active" && members.length > 0 && members.every((m) => paid[m]);

  app.innerHTML = `
    <header>
      <p class="eyebrow">Ajo · a savings circle on Stellar</p>
      <h1>${escape(circle.name)}</h1>
      <p class="sub">
        <span class="pill pill-${state.toLowerCase()}">${STATE_LABEL[state] ?? state}</span>
        ${amount(circle.contribution)} ${ASSET_CODE} each ·
        ${members.length} member${members.length === 1 ? "" : "s"} ·
        pot of <strong>${amount(pot)} ${ASSET_CODE}</strong>
      </p>
    </header>

    <section class="book">
      <div class="book-head">
        <h2>${state === "Open" ? "Who has signed up" : `Round ${circle.round} of ${members.length}`}</h2>
        ${recipient ? `<p class="turn">This round pays <strong>${short(recipient)}</strong>${recipient === me ? " — that's you" : ""}</p>` : ""}
      </div>

      ${
        members.length === 0
          ? `<p class="empty">Nobody has joined yet. Be the first.</p>`
          : `<ol class="members">
        ${members
          .map((m, i) => {
            const isTurn = recipient === m;
            const hasPaid = paid[m];
            return `<li class="${isTurn ? "is-turn" : ""} ${m === me ? "is-me" : ""}">
              <span class="pos">${i + 1}</span>
              <span class="who">${short(m)}${m === me ? ' <em>you</em>' : ""}</span>
              <span class="status">${
                state === "Open"
                  ? `collects round ${i + 1}`
                  : hasPaid
                    ? `<span class="stamp">PAID ✓</span>`
                    : `<span class="owing">owing</span>`
              }</span>
            </li>`;
          })
          .join("")}
      </ol>`
      }
    </section>

    <section class="actions">
      ${
        !me
          ? `<button data-act="connect" class="primary">Open my wallet</button>`
          : `<p class="me">Connected as <strong>${short(me)}</strong></p>`
      }
      ${
        me && state === "Open" && !isMember
          ? `<button data-act="join" class="primary">Join this circle</button>`
          : ""
      }
      ${
        me && state === "Active" && isMember && !paid[me]
          ? `<button data-act="contribute" class="primary">Pay my ${amount(circle.contribution)} ${ASSET_CODE}</button>`
          : ""
      }
      ${
        me && state === "Active" && isMember && paid[me]
          ? `<p class="done">You've paid round ${circle.round}. ${fullyFunded ? "" : "Waiting on the others."}</p>`
          : ""
      }
      ${
        fullyFunded
          ? `<button data-act="payout" class="primary">Release the pot to ${short(recipient)}</button>`
          : ""
      }
      ${
        state === "Complete"
          ? `<p class="done">Every member has collected once. The circle is closed.</p>`
          : ""
      }
    </section>

    ${chatPanel(messages, members, paid, state, isMember)}

    <p class="status-line" id="msg"></p>

    <footer>
      <a href="${EXPLORER}/contract/${CONTRACT_ID}" target="_blank" rel="noreferrer">
        Contract ${short(CONTRACT_ID)} on Stellar testnet ↗
      </a>
      <p class="fine">
        Testnet only — these are not real funds. Anyone can release a fully funded
        pot; it can only ever go to whoever's turn it is.
      </p>
    </footer>
  `;

  app.querySelectorAll("button[data-act]").forEach((b) =>
    b.addEventListener("click", () => act(b.dataset.act, b)),
  );

  const say = app.querySelector("#say");
  if (say) {
    const send = app.querySelector('button[data-act="say"]');
    say.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        send?.click();
      }
    });
  }
}

/// The circle's own channel.
///
/// Not a generic chat box bolted on the side: an ajo runs on members knowing and
/// chasing each other, so every message carries whether that person has actually
/// paid the open round. The social pressure *is* the mechanism.
function chatPanel(messages, members, paid, state, isMember) {
  if (messages === undefined) {
    return `<section class="chat"><h2>Circle chat</h2>
      <p class="empty">Reading the conversation off the ledger…</p></section>`;
  }
  if (messages === null) {
    return `<section class="chat"><h2>Circle chat</h2>
      <p class="empty">Couldn't load the conversation just now.</p></section>`;
  }

  const body = messages.length
    ? messages
        .map((m) => {
          const inCircle = members.includes(m.member);
          const owing = state === "Active" && inCircle && !paid[m.member];
          return `<li class="${m.member === me ? "is-me" : ""}">
            <div class="said-by">
              <span class="who">${short(m.member)}${m.member === me ? ' <em>you</em>' : ""}</span>
              ${
                state === "Active" && inCircle
                  ? `<span class="${owing ? "owing" : "stamp"}">${owing ? "owing" : "PAID ✓"}</span>`
                  : ""
              }
              <span class="when">${m.at ? m.at.toLocaleString() : ""}</span>
            </div>
            <p class="said">${escape(m.text)}</p>
            ${m.txHash ? `<a class="said-tx" href="${EXPLORER}/tx/${m.txHash}" target="_blank" rel="noreferrer">on chain ↗</a>` : ""}
          </li>`;
        })
        .join("")
    : `<li class="empty-chat"><p class="empty">Nothing said yet.</p></li>`;

  return `
    <section class="chat">
      <div class="book-head">
        <h2>Circle chat</h2>
        <p class="turn">Members only — enforced by the contract, not by a moderator</p>
      </div>
      <ul class="messages">${body}</ul>
      ${
        isMember
          ? `<div class="say-row">
              <input id="say" type="text" maxlength="280" placeholder="Say something to your circle…" />
              <button data-act="say" class="primary">Send</button>
            </div>`
          : `<p class="fine">${me ? "Only members of this circle can post." : "Connect a wallet to join the conversation."}</p>`
      }
      <p class="fine">
        Messages are contract events, so each one is a signed transaction from the
        member who sent it and nobody can post as someone else. Nothing is stored on
        the ledger, which means history lasts only as long as the network keeps
        events — about a week on testnet.
      </p>
    </section>
  `;
}

const ACTIONS = {
  connect: { run: async () => { me = await connectedAddress(); }, busy: "Opening wallet…" },
  join: { run: () => invoke("join", addr(me)), busy: "Signing you into the book…" },
  contribute: { run: () => invoke("contribute", addr(me)), busy: "Sending your contribution…" },
  payout: { run: () => invoke("payout"), busy: "Releasing the pot…" },
  say: {
    busy: "Signing your message…",
    run: async () => {
      const input = document.querySelector("#say");
      const text = input.value.trim();
      if (!text) throw new Error("Type something first.");
      const res = await invoke("say", addr(me), str(text));
      input.value = "";
      return res;
    },
  },
};

async function act(name, button) {
  const msg = document.querySelector("#msg");
  const action = ACTIONS[name];
  button.disabled = true;
  msg.className = "status-line working";
  msg.textContent = action.busy;

  try {
    const res = await action.run();
    if (res?.hash) {
      msg.className = "status-line ok";
      msg.innerHTML = `Done. <a href="${EXPLORER}/tx/${res.hash}" target="_blank" rel="noreferrer">View the transaction ↗</a>`;
    } else {
      msg.textContent = "";
    }
    await load();
  } catch (e) {
    msg.className = "status-line bad";
    msg.textContent = e.message ?? String(e);
    button.disabled = false;
  }
}

function fail(text) {
  app.innerHTML = `<div class="fatal"><h1>Can't open the book</h1><p>${escape(text)}</p></div>`;
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

// Draw the book from chain state first — that needs no wallet and must not wait on
// one. Then look for a wallet in the background and redraw if we find one.
load()
  .then(() => connectedAddress())
  .then((a) => {
    if (a) {
      me = a;
      return load();
    }
  })
  .catch((e) => fail(e.message ?? String(e)));
