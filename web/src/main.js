import "./style.css";
import QRCode from "qrcode";
import {
  addr,
  connectedAddress,
  createCircle,
  invoke,
  isStellarAddress,
  readMessages,
  sendXlm,
  str,
  u32,
  view,
} from "./stellar.js";
import {
  ASSET_CODE,
  BILLERS,
  DECIMALS,
  DEMO_CIRCLE,
  EXPLORER,
  OPEN_CIRCLE,
} from "./config.js";

const app = document.querySelector("#app");

// The contract's `State` enum has explicit discriminants, so it comes back over
// the wire as a plain number rather than a tagged variant. Normalise it.
const STATES = ["Open", "Active", "Complete"];
const STATE_LABEL = { Open: "Taking names", Active: "Running", Complete: "Finished" };

const MINE_KEY = "ajo.circles";

let me = null;

const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
const amount = (raw) =>
  (Number(raw) / 10 ** DECIMALS).toLocaleString(undefined, { maximumFractionDigits: 4 });

function stateName(raw) {
  if (typeof raw === "number" || typeof raw === "bigint") return STATES[Number(raw)] ?? "Open";
  if (raw && typeof raw === "object") return Object.keys(raw)[0] ?? "Open";
  return String(raw ?? "Open");
}

// --- circles you have made, remembered locally -----------------------------

const myCircles = () => {
  try {
    return JSON.parse(localStorage.getItem(MINE_KEY) ?? "[]").filter(Boolean);
  } catch {
    return [];
  }
};

function rememberCircle(id) {
  const all = myCircles();
  if (!all.includes(id)) localStorage.setItem(MINE_KEY, JSON.stringify([id, ...all]));
}

// --- routing ---------------------------------------------------------------

function route() {
  const hash = location.hash.replace(/^#/, "");
  if (hash === "new") return { view: "new" };
  if (hash === "spend") return { view: "spend" };
  const match = hash.match(/^c=([A-Z0-9]+)$/);
  return { view: "circle", id: match ? match[1] : DEMO_CIRCLE };
}

/// The link to share for a circle — absolute, so it survives being pasted
/// anywhere, and correct under the repo-name base path on GitHub Pages.
const circleLink = (id) => `${location.origin}${location.pathname}#c=${id}`;

const go = (hash) => {
  location.hash = hash;
};

window.addEventListener("hashchange", () => render());

// --- top level -------------------------------------------------------------

function chrome(inner, { id } = {}) {
  const mine = myCircles();
  return `
    <nav class="top">
      <a class="brand" href="#c=${DEMO_CIRCLE}">Ajo</a>
      <div class="top-right">
        ${
          mine.length
            ? `<select id="switch" aria-label="Switch circle">
                 <option value="${DEMO_CIRCLE}" ${id === DEMO_CIRCLE ? "selected" : ""}>Demo circle</option>
                 ${mine
                   .map(
                     (c) =>
                       `<option value="${c}" ${c === id ? "selected" : ""}>${short(c)}</option>`,
                   )
                   .join("")}
               </select>`
            : ""
        }
        <a class="btn-link" href="#spend">Send &amp; pay</a>
        <a class="btn-link" href="#new">Start a circle</a>
      </div>
    </nav>
    ${inner}
  `;
}

async function render() {
  const r = route();
  if (r.view === "new") return renderNew();
  if (r.view === "spend") return renderSpend();
  return renderCircle(r.id);
}

function wire() {
  app.querySelectorAll("button[data-act]").forEach((b) =>
    b.addEventListener("click", () => act(b.dataset.act, b)),
  );

  const sw = app.querySelector("#switch");
  if (sw) sw.addEventListener("change", () => go(`c=${sw.value}`));

  const qr = app.querySelector("#qr");
  if (qr) {
    const link = app.querySelector("#link")?.value;
    // A failed QR must not take the page with it — the link is still copyable.
    QRCode.toCanvas(qr, link, { width: 150, margin: 1 }).catch(() => {
      qr.replaceWith(Object.assign(document.createElement("p"), {
        className: "fine",
        textContent: "QR unavailable — use the link.",
      }));
    });
  }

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

// --- the circle view -------------------------------------------------------

async function renderCircle(contractId) {
  app.innerHTML = chrome(`<p class="loading">Opening the book…</p>`, { id: contractId });

  let circle, members;
  try {
    circle = await view(contractId, "circle");
    members = await view(contractId, "payout_order");
  } catch (e) {
    return fail(
      `Could not open that circle. ${short(contractId)} may not be an Ajo circle, or the network is unreachable.`,
      contractId,
    );
  }

  const round = circle.round;
  const paid = {};
  if (round > 0) {
    await Promise.all(
      members.map(async (m) => {
        paid[m] = await view(contractId, "has_contributed", u32(round), addr(m));
      }),
    );
  }

  paint(contractId, circle, members, paid, undefined);

  // Chat means walking back through a week of ledgers a window at a time, which
  // is far slower than reading state. Let the book land first.
  const messages = await readMessages(contractId).catch(() => null);
  paint(contractId, circle, members, paid, messages);
}

function paint(contractId, circle, members, paid, messages) {
  const state = stateName(circle.state);
  const pot = BigInt(circle.contribution) * BigInt(members.length);
  const recipient = state === "Active" ? members[circle.round - 1] : null;
  const isMember = me && members.includes(me);
  const fullyFunded =
    state === "Active" && members.length > 0 && members.every((m) => paid[m]);
  const canJoin = me && state === "Open" && !isMember && members.length < circle.max_members;

  app.innerHTML = chrome(
    `
    <header>
      <p class="eyebrow">A savings circle on Stellar</p>
      <h1>${escape(circle.name)}</h1>
      <p class="sub">
        <span class="pill pill-${state.toLowerCase()}">${STATE_LABEL[state] ?? state}</span>
        ${amount(circle.contribution)} ${ASSET_CODE} each ·
        ${members.length} of ${circle.max_members} places taken ·
        ${
          // While a circle is still filling, the pot is whatever it would be if it
          // started now — which is not what anyone means by "the pot". Show what
          // it grows to instead, and say that is what it is.
          state === "Open"
            ? `pot of up to <strong>${amount(BigInt(circle.contribution) * BigInt(circle.max_members))} ${ASSET_CODE}</strong>`
            : `pot of <strong>${amount(pot)} ${ASSET_CODE}</strong>`
        }
      </p>
    </header>

    ${onlooker(state, isMember, members, circle)}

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
            return `<li class="${isTurn ? "is-turn" : ""} ${m === me ? "is-me" : ""}">
              <span class="pos">${i + 1}</span>
              <span class="who">${short(m)}${m === me ? ' <em>you</em>' : ""}</span>
              <span class="status">${
                state === "Open"
                  ? `collects round ${i + 1}`
                  : paid[m]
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
      ${!me ? `<button data-act="connect" class="primary">Open my wallet</button>` : `<p class="me">Connected as <strong>${short(me)}</strong></p>`}
      ${canJoin ? `<button data-act="join" class="primary">Join this circle</button>` : ""}
      ${
        me && state === "Active" && isMember && !paid[me]
          ? `<button data-act="contribute" class="primary">Pay my ${amount(circle.contribution)} ${ASSET_CODE}</button>`
          : ""
      }
      ${
        me && state === "Active" && isMember && paid[me]
          ? `<p class="done">You've paid round ${circle.round}.${fullyFunded ? "" : " Waiting on the others."}</p>`
          : ""
      }
      ${
        me && state === "Open" && isMember && members.length >= 2 && me === circle.admin
          ? `<button data-act="start" class="primary">Start the circle</button>`
          : ""
      }
      ${fullyFunded ? `<button data-act="payout" class="primary">Release the pot to ${short(recipient)}</button>` : ""}
      ${state === "Complete" ? `<p class="done">Every member has collected once. The circle is closed.</p>` : ""}
    </section>

    <p class="status-line" id="msg"></p>

    ${sharePanel(contractId, state, members, circle)}

    ${chatPanel(messages, members, paid, state, isMember)}

    <footer>
      <a href="${EXPLORER}/contract/${contractId}" target="_blank" rel="noreferrer">
        Contract ${short(contractId)} on Stellar testnet ↗
      </a>
      <p class="fine">
        Testnet only — these are not real funds. Anyone can release a fully funded
        pot; it can only ever go to whoever's turn it is.
      </p>
    </footer>
  `,
    { id: contractId },
  );

  wire();
}

/// What a visitor who cannot act should be told, instead of a page of dead buttons.
function onlooker(state, isMember, members, circle) {
  if (isMember) return "";

  if (state === "Active" || state === "Complete") {
    return `<div class="notice">
      <p><strong>You're looking at someone else's circle.</strong> This one has already
      started, so its membership is closed — that is the point, nobody can be added
      or removed once money is moving. There is nothing for you to press here.</p>
      <p>To actually use it:
      <a href="#c=${OPEN_CIRCLE}">join the open circle</a>, which still has places,
      or <a href="#new">start your own</a> and invite people with the link.</p>
    </div>`;
  }

  if (members.length >= circle.max_members) {
    return `<div class="notice"><p>This circle is full. <a href="#new">Start your own</a>.</p></div>`;
  }

  if (!me) {
    return `<div class="notice">
      <p>This circle is still taking members. Connect a wallet to join it, or
      <a href="#new">start your own</a>.</p>
    </div>`;
  }
  return "";
}

/// Inviting people.
///
/// There is no on-chain directory of circles, so the link *is* the invitation —
/// which makes sharing it the only way anyone else can find this circle. The QR
/// matters more than it looks: the people most likely to be in an ajo are on
/// phones, in a room together, and a camera beats typing a 56-character address.
function sharePanel(contractId, state, members, circle) {
  const link = circleLink(contractId);
  const placesLeft = circle.max_members - members.length;

  return `
    <section class="share">
      <div class="book-head">
        <h2>Invite people</h2>
        ${
          state === "Open"
            ? `<p class="turn">${placesLeft} ${placesLeft === 1 ? "place" : "places"} still free</p>`
            : `<p class="turn">Membership is closed, but anyone can watch</p>`
        }
      </div>

      <div class="share-body">
        <div class="qr"><canvas id="qr" width="150" height="150"></canvas></div>
        <div class="share-link">
          <input id="link" type="text" readonly value="${link}" />
          <button data-act="copy" class="primary">Copy link</button>
          <p class="fine">
            Point a phone camera at the code, or send the link. Whoever opens it
            sees this circle — and if there are places free and they have a wallet,
            they can join it.
          </p>
        </div>
      </div>
    </section>
  `;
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

// --- starting a circle -----------------------------------------------------

function renderNew() {
  app.innerHTML = chrome(`
    <header>
      <p class="eyebrow">A savings circle on Stellar</p>
      <h1>Start a circle</h1>
      <p class="sub">
        You set the amount and the number of places. Everyone pays that amount each
        round, and one member takes the whole pot, until everyone has had a turn.
      </p>
    </header>

    <section class="form">
      <label>
        <span>What is this circle called?</span>
        <input id="f-name" type="text" maxlength="60" placeholder="ChainConnect NG monthly" />
      </label>

      <label>
        <span>How much does each member pay per round?</span>
        <input id="f-amount" type="number" min="0.0000001" step="0.1" value="10" />
        <small>${ASSET_CODE} — testnet, so this is not real money.</small>
      </label>

      <label>
        <span>How many places?</span>
        <input id="f-size" type="number" min="2" max="20" step="1" value="4" />
        <small>Between 2 and 20. That is also how many rounds the circle runs.</small>
      </label>

      <button data-act="create" class="primary">Create the circle</button>
      <p class="status-line" id="msg"></p>

      <p class="fine">
        This deploys your own copy of the contract and makes you its admin. It costs a
        little testnet XLM, so your wallet needs funding from
        <a href="https://friendbot.stellar.org" target="_blank" rel="noreferrer">friendbot</a> first.
        Two signatures: one to create it, one to set it up.
      </p>
    </section>
  `);
  wire();
}

// --- sending, and spending -------------------------------------------------

/// What the pot is *for*.
///
/// Collecting an ajo payout is not the end of the story — the whole reason to
/// want the early slot is that there is something you need to pay for. So the
/// app can send XLM onward, and can settle a "bill" to a named account with your
/// reference attached.
///
/// The bill part is a demonstration and is labelled as one everywhere it appears:
/// the payment and the memo are real and verifiable, the biller is a testnet
/// account I made, and no airtime reaches anybody's phone. See config.js.
function renderSpend() {
  app.innerHTML = chrome(`
    <header>
      <p class="eyebrow">A savings circle on Stellar</p>
      <h1>Send &amp; pay</h1>
      <p class="sub">
        A pot is for spending. Send XLM to someone, or settle a bill with a
        reference attached.
      </p>
    </header>

    <section class="form">
      <h2>Send XLM</h2>
      <label>
        <span>To which address?</span>
        <input id="s-to" type="text" placeholder="G…" spellcheck="false" />
        <small>A Stellar address — starts with G, 56 characters.</small>
      </label>
      <label>
        <span>How much?</span>
        <input id="s-amount" type="number" min="0.0000001" step="0.5" value="5" />
        <small>${ASSET_CODE}, on testnet.</small>
      </label>
      <label>
        <span>Reference <em>(optional)</em></span>
        <input id="s-memo" type="text" maxlength="28" placeholder="December dues" />
        <small>Rides along with the payment, publicly and permanently. 28 characters.</small>
      </label>
      <button data-act="send" class="primary">Send</button>
      <p class="status-line" id="msg"></p>
    </section>

    <section class="form bills">
      <h2>Pay a bill</h2>

      <div class="notice warn">
        <p><strong>Read this first — these billers are not real.</strong> They are
        ordinary testnet accounts I created. Paying one sends a genuine testnet XLM
        payment with your reference in the memo, and you can check it on the
        explorer. What does <em>not</em> happen is airtime arriving on a phone.</p>
        <p>It is here because settlement is the half of a bill payment a blockchain
        can actually do, and because that is what an ajo pot gets spent on. The
        other half needs a provider, and there isn't one.</p>
      </div>

      <label>
        <span>What are you paying?</span>
        <select id="b-biller">
          ${BILLERS.map((b) => `<option value="${b.id}">${b.label}</option>`).join("")}
        </select>
      </label>
      <label>
        <span id="b-hint-label">${BILLERS[0].hint}</span>
        <input id="b-ref" type="text" maxlength="28" placeholder="08012345678" />
      </label>
      <label>
        <span>How much?</span>
        <input id="b-amount" type="number" min="0.0000001" step="0.5" value="2" />
        <small>${ASSET_CODE}, on testnet.</small>
      </label>
      <button data-act="paybill" class="primary">Pay</button>
      <p class="status-line" id="bill-msg"></p>
    </section>
  `);
  wire();

  const sel = app.querySelector("#b-biller");
  sel?.addEventListener("change", () => {
    const b = BILLERS.find((x) => x.id === sel.value);
    const label = app.querySelector("#b-hint-label");
    if (b && label) label.textContent = b.hint;
  });
}

// --- actions ---------------------------------------------------------------

const ACTIONS = {
  connect: {
    busy: "Opening wallet…",
    run: async () => {
      me = await connectedAddress({ timeoutMs: 20_000 });
      if (!me) throw new Error("No wallet connected. Install Freighter and set it to Testnet.");
      await render();
    },
  },
  join: {
    busy: "Signing you into the book…",
    run: () => invoke(circleId(), "join", addr(me)),
  },
  start: { busy: "Starting the circle…", run: () => invoke(circleId(), "start") },
  contribute: {
    busy: "Sending your contribution…",
    run: () => invoke(circleId(), "contribute", addr(me)),
  },
  payout: { busy: "Releasing the pot…", run: () => invoke(circleId(), "payout") },
  say: {
    busy: "Signing your message…",
    run: async () => {
      const input = document.querySelector("#say");
      const text = input.value.trim();
      if (!text) throw new Error("Type something first.");
      const res = await invoke(circleId(), "say", addr(me), str(text));
      input.value = "";
      return res;
    },
  },
  copy: {
    busy: "",
    reload: false,
    run: async () => {
      const input = document.querySelector("#link");
      try {
        await navigator.clipboard.writeText(input.value);
      } catch {
        // Clipboard access can be refused; selecting the text still lets them copy.
        input.select();
        throw new Error("Couldn't copy automatically — the link is selected, press Ctrl+C.");
      }
      const btn = document.querySelector('button[data-act="copy"]');
      if (btn) {
        btn.textContent = "Copied ✓";
        setTimeout(() => (btn.textContent = "Copy link"), 2000);
      }
      return null;
    },
  },
  send: {
    busy: "Signing the payment…",
    reload: false,
    run: () =>
      sendXlm({
        to: document.querySelector("#s-to").value,
        amount: document.querySelector("#s-amount").value,
        memo: document.querySelector("#s-memo").value.trim(),
      }),
  },
  paybill: {
    busy: "Signing the payment…",
    reload: false,
    msgId: "bill-msg",
    run: () => {
      const biller = BILLERS.find((b) => b.id === document.querySelector("#b-biller").value);
      const ref = document.querySelector("#b-ref").value.trim();
      if (!ref) throw new Error(`Enter the ${biller.hint.toLowerCase()}.`);
      return sendXlm({
        to: biller.account,
        amount: document.querySelector("#b-amount").value,
        memo: `${biller.id}:${ref}`,
      });
    },
  },
  create: {
    busy: "Creating your circle — two signatures…",
    reload: false,
    run: async () => {
      const name = document.querySelector("#f-name").value.trim();
      const perRound = Number(document.querySelector("#f-amount").value);
      const places = Number(document.querySelector("#f-size").value);

      if (!name) throw new Error("Give the circle a name.");
      if (!(perRound > 0)) throw new Error("The contribution must be more than zero.");
      if (!Number.isInteger(places) || places < 2 || places > 20) {
        throw new Error("A circle needs between 2 and 20 places.");
      }

      const id = await createCircle({
        name,
        contribution: Math.round(perRound * 10 ** DECIMALS),
        maxMembers: places,
      });
      rememberCircle(id);
      go(`c=${id}`);
      return { created: id };
    },
  },
};

const circleId = () => route().id ?? DEMO_CIRCLE;

async function act(name, button) {
  const action = ACTIONS[name];
  const msg = document.querySelector(`#${action.msgId ?? "msg"}`);
  button.disabled = true;
  if (msg) {
    msg.className = "status-line working";
    msg.textContent = action.busy;
  }

  try {
    const res = await action.run();
    if (res?.hash && msg) {
      msg.className = "status-line ok";
      msg.innerHTML = `Done. <a href="${EXPLORER}/tx/${res.hash}" target="_blank" rel="noreferrer">View the transaction ↗</a>`;
    }
    if (action.reload !== false && name !== "connect") {
      await render();
    } else {
      // No redraw is coming, so this button has to be given back.
      button.disabled = false;
    }
  } catch (e) {
    if (msg) {
      msg.className = "status-line bad";
      msg.textContent = e.message ?? String(e);
    }
    button.disabled = false;
  }
}

function fail(text, id) {
  app.innerHTML = chrome(
    `<div class="fatal"><h1>Can't open the book</h1><p>${escape(text)}</p>
     <p><a href="#new">Start your own circle</a> instead.</p></div>`,
    { id },
  );
  wire();
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

// Draw from chain state first — that needs no wallet and must not wait on one.
// Then look for a wallet in the background and redraw if we find one.
render()
  .then(() => connectedAddress())
  .then((a) => {
    if (a) {
      me = a;
      return render();
    }
  })
  .catch((e) => fail(e.message ?? String(e)));
