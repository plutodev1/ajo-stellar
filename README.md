# 📗 Ajo — a rotating savings circle on Stellar

A Soroban contract that runs an *ajo*: a fixed group, a fixed amount, and a pot
that goes to a different member every round until everyone has had a turn.

Members pay in, one member collects, and the circle has its own member-only channel
so the people in it can chase each other the way a real ajo does.

> **Status: working on testnet.** The contract is complete and tested. The web app
> covers the member's side of a circle. There are things it deliberately does not do
> yet — they are listed under [What is not done](#what-is-not-done), and I would
> rather you read that section than find out the hard way.

## Live on Stellar testnet

**Try it:** **https://plutodev1.github.io/ajo-stellar/**

No wallet needed to read. With [Freighter](https://www.freighter.app/) on Testnet
(and some free XLM from [friendbot](https://friendbot.stellar.org)) you can:

- **Join a circle that is still open** —
  [`CBCP3IKA…SKH7`](https://plutodev1.github.io/ajo-stellar/#c=CBCP3IKAUHEFVUBGT3LLCQ7E2FFOTIUWRJKPYDX25NYY7SFWSQRLSKH7)
  has **two free places and no members**, deliberately. Freighter holds several
  accounts, so one person can join with two of them, start the circle once it is
  full, pay both rounds and watch the pot rotate — the whole cycle, on your own.
- **Start your own circle** from the app. The contract wasm is already uploaded to
  testnet, so making a circle is a `create_contract` against its hash plus
  `initialize` — two signatures from your wallet, no factory contract, and the
  circle belongs to you. Share the link and people can join it.

The circle below is the worked example: already running, so its membership is
closed and there is nothing to press. The app says so rather than showing you dead
buttons.

**Contract:** [`CD5NHGBIBZWIIJFW2QWWYQQIF77LDEXMXRXVOSV6UXLHCLE6H6MP6K2Y`](https://stellar.expert/explorer/testnet/contract/CD5NHGBIBZWIIJFW2QWWYQQIF77LDEXMXRXVOSV6UXLHCLE6H6MP6K2Y)
**Asset:** native XLM via its Stellar asset contract, `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

A complete round of a three-member circle, each contributing 100 XLM, run end to
end. Every link is a real testnet transaction:

| Step | Transaction |
|---|---|
| Upload wasm | [`0c6298f8…`](https://stellar.expert/explorer/testnet/tx/0c6298f8bc9aaa059f84b641afdfc937f98e3c67acafe39329748c2cacf63ab9) |
| Deploy contract | [`5edad5b8…`](https://stellar.expert/explorer/testnet/tx/5edad5b8f34635c0bb2188a01e89be0350626fdafe6b131b87aa3873f180ac2a) |
| Open the circle | [`b9d250f9…`](https://stellar.expert/explorer/testnet/tx/b9d250f9b9366077d48502efb74307e93cb784b5a8f6ca8df9649ee3222f9ff8) |
| Ada joins | [`ee482788…`](https://stellar.expert/explorer/testnet/tx/ee48278875b6dbdc5f404dd2f39cacd0b7ca1ded6eddd54622133cf8fb69c325) |
| Bola joins | [`c9b59a3c…`](https://stellar.expert/explorer/testnet/tx/c9b59a3c397917d1d49e959396455801963e069828a21014ba550329cce07a87) |
| Chidi joins | [`59e9b7a9…`](https://stellar.expert/explorer/testnet/tx/59e9b7a923768db137af38a3432ed935b00e0941bf0f861143dd78a31cfa5b8a) |
| Circle starts | [`3c06ebb8…`](https://stellar.expert/explorer/testnet/tx/3c06ebb8840a77e268d0188b4170d3f34d3484fa6fefca56e223c38f4ddf3633) |
| Ada contributes | [`ba17d985…`](https://stellar.expert/explorer/testnet/tx/ba17d9850531d7ab8e8841a5e8501548df0ae51fcd08cb9870a16d1a67174f8d) |
| Bola contributes | [`69f92a3c…`](https://stellar.expert/explorer/testnet/tx/69f92a3cd577e7793bd0e30ddb89aad69c8fba1987a540f53cec9d23d2c39391) |
| Chidi contributes | [`7a8cfb50…`](https://stellar.expert/explorer/testnet/tx/7a8cfb5012a53fc827f703fcb20a046b01c164f5a519cec400d4aa07c663ab4c) |
| **Pot of 300 XLM released to Ada** | [`35ba2251…`](https://stellar.expert/explorer/testnet/tx/35ba22519fffdcff6346a41a7b71cfcf1fa4c42831694d483199cced14ab6b82) |
| Ada says thanks | [`49db1c1b…`](https://stellar.expert/explorer/testnet/tx/49db1c1bb4d4a69986090fae2f387f99a04420fcb1d5d9f5175ad0a7e0a46a88) |
| Bola replies | [`573a3fad…`](https://stellar.expert/explorer/testnet/tx/573a3fad59d603cb9aad2efdcc47011a669290ab990eb0e230173286ec14795c) |
| Chidi replies | [`4fedbbaa…`](https://stellar.expert/explorer/testnet/tx/4fedbbaa8dc159472f08c8056842a1e07c9cf61c5f08a47540bbb9dca8bcdf5f) |

You can check the current state yourself without deploying anything:

```bash
npm install && npm run verify
```

which reads the live contract and prints:

```
state      Active
round      2 of 3
each pays  100 XLM
pot        300 XLM

payout order
  1. ada    GD6O2E…NGGN  ← already collected
  2. bola   GBNGVY…G3SU
  3. chidi  GCRLG5…7LHN

round funding
  round 1: 3/3 paid
  round 2: 0/3 paid
  round 3: 0/3 paid

contract holds 0 XLM — a released pot should leave nothing behind
```

The circle is sitting mid-cycle on purpose: round 1 is settled, round 2 is open and
unfunded. That is the interesting state to poke at.

---

## What an ajo is

In Nigeria, *ajo* — also called *esusu*, and known more generally as a ROSCA — is
how an enormous amount of saving actually happens. Ten people agree on ₦20,000 a
month. Every month all ten pay in, and one of them takes the whole ₦200,000. Next
month the next person takes it. After ten months everyone has paid in exactly what
they took out, and every single one of them got one month where they could afford
something they could never have saved up for alone.

Nobody earns interest. What the circle redistributes is **timing**, and timing is
the thing a bank will not sell you if you have no credit history.

## The problem this contract solves

The maths has never been the hard part. The hard part is that one person — the
keeper — holds the money and the book. Which means:

- The pot sits in the keeper's account between rounds, and everybody just has to trust that.
- The book is the keeper's spreadsheet, or their memory. Members cannot audit it.
- If the keeper disappears, so does the circle, and often the money.
- Getting paid depends on the keeper being available and willing on the day.

This contract takes the keeper out of the trusted position without taking them out
of the circle:

| | Traditional ajo | This contract |
|---|---|---|
| Who holds the pot | The keeper | The contract |
| Who knows the payout order | The keeper decides | Fixed at join time, public, unchangeable once started |
| Who can release a payout | The keeper | **Anyone** — including the member who is owed |
| Can the keeper skip someone | Yes | No |
| Can a member see the book | If the keeper shows them | Always, on-chain |

The one thing it does not fix is a member who stops paying. See
[What is not done](#what-is-not-done).

## How it works

1. **`initialize`** — the admin opens a circle: an asset, an amount per round, and
   how many places.
2. **`join`** — members sign themselves in. Joining is free; the first money moves
   later. **Join order is payout order**, and it is public before the circle starts,
   so nobody is agreeing to an unknown position.
3. **`start`** — freezes membership and opens round 1. A circle can start before it
   is full — six people who showed up should not be held hostage by two who didn't —
   but that is a judgement call, so only the admin may do it. Starting a circle that
   is already **full** is not a judgement call, so **anyone** may do that. Otherwise
   a circle whose admin goes quiet strands its members, all signed up and none able
   to begin. (I know, because I built exactly that trap and walked into it.)
4. **`contribute`** — every member pays every round. Including the member collecting
   this round, and including members who already collected. That symmetry is the
   whole point — over a full cycle you put in exactly what you take out.
5. **`payout`** — once the round is fully funded, the pot goes to whoever's turn it
   is. **This call is unpermissioned**, because there is nothing to decide: the
   recipient is fixed by join order and the amount is fixed by the contribution. So
   nobody has to wait on the admin to be online to get paid.

6. **`say`** — members talk to their circle. See [Circle chat](#circle-chat).

Making a circle needs no factory contract. The wasm is uploaded once; after that
anyone can `create_contract` against its hash and `initialize` their own instance,
straight from their wallet. `npm run new-circle` does exactly what the app's
"Start a circle" button does, which is how that path is tested without a browser.

The circle closes itself after the last member collects.

## Circle chat

An ajo is held together by people knowing and chasing each other — the keeper's
real job is as much social as financial. So the circle has its own channel, and
**membership in it is the same membership that controls the money**: `say` rejects
any address that is not in the payout order. There is no moderator, because there
is nothing to moderate that the member list does not already decide.

In the app, every message carries whether that person has actually paid the open
round. That is the point of putting chat here rather than in a WhatsApp group: the
promise and the proof sit in the same line.

Messages are emitted as **contract events**, not stored in contract state. That
means:

- Each message is a signed transaction from the member who sent it, so nobody can
  post as someone else, and each one links to its transaction on the explorer.
- Chatter costs the circle nothing in storage, and the contract never reads messages
  back — how much a circle talks cannot affect its finances. `talking_does_not_excuse_paying`
  is a test, not a hope.
- **History is not permanent.** It lasts as long as the network retains events,
  about a week on testnet. The UI says so rather than pretending otherwise.

One sharp edge worth recording, because it cost me an hour: `soroban-rpc` refuses
to scan more than 10,000 ledgers in a single `getEvents` call, and it answers an
over-wide range with an *empty result rather than an error*. A naive "just ask for
everything" query silently returns no messages at all. `readMessages` therefore
walks backwards a window at a time.

## Inviting people, and spending the pot

**Invite.** There is no on-chain directory of circles, so the link *is* the
invitation. Every circle page has a copy-link box and a QR code — the people most
likely to be in an ajo are on phones, in a room together, and a camera beats typing
a 56-character address.

**Send XLM.** A plain Stellar payment to any address, with an optional reference in
the memo. Entirely real.

**Pay a bill — and read this part carefully.** The app can settle a "bill" to a
named account with your reference attached. The payment and the memo are genuine,
on-chain and checkable on the explorer. **The billers are not.** They are ordinary
testnet accounts I created, and no airtime reaches anybody's phone. The app says so
in a warning box above the form, and `config.js` says so next to the addresses.

It is in here because collecting an ajo pot is not the end of the story — the pot
exists to be spent, usually on exactly these things — and because settlement is the
half of a bill payment that a blockchain can actually do. The other half needs a
provider integration, and there isn't one. If that distinction matters to your
scoring, score it as not done; that is the honest reading.

### Why `payout` is open to anyone

This looked like a security hole when I wrote it, so to be explicit: a caller
chooses nothing. The recipient comes from the stored member list indexed by the
current round, and the amount is `contribution × members`. The worst a hostile
caller can do is pay somebody else on time.

## What is not done

Being straight about the gaps, because the alternative is you finding them:

- **No default handling.** If a member stops contributing, the circle stalls at that
  round — funds already paid in stay in the contract and nobody can withdraw them.
  Real ajo handles this socially (the keeper chases you, your family hears about it).
  A real version needs a deadline, and then either a grace period, a replacement
  member, or a refund path. `round_started` is recorded and `round_seconds` exists in
  spirit, but **nothing enforces a deadline yet.**
- **No emergency exit.** There is no admin withdraw and no circle cancellation. That
  is deliberate — an admin who can move the pot is the exact problem this is meant to
  remove — but it does mean a stalled circle is stuck.
- **Payout order is join order, first come first served.** Real circles often
  auction or negotiate who goes early, since an early slot is worth more. Not modelled.
- **No directory of circles.** Each circle is its own contract instance, created
  straight from the uploaded wasm hash, and the app remembers the ones you made in
  `localStorage`. There is no on-chain index, so the only way to share a circle is
  to send its link. A registry contract is the obvious next step.
- **Admin is a single address.** Fine for a community treasurer; not fine for a large group.
- **Not audited.** Tested, not audited. Testnet only. Do not put real money in this.
- **No way to leave a circle, or to wind one up.** Once you join, you are in until
  the cycle finishes.
- **Bill payment is settlement only.** No provider integration exists, so paying a
  "biller" moves testnet XLM to a testnet account and nothing else happens. Labelled
  as such in the UI. Sending XLM to a person, by contrast, is completely real.
- **Chat history is not permanent**, and there is no way to page further back than
  the network's event retention (about a week on testnet). A circle that wanted a
  durable record would have to store messages, which costs ledger space.
- **Chat is public.** Events are readable by anyone, so a circle's conversation is
  not private between its members. Only *posting* is restricted.
- **The wallet library is deprecated.** The app uses `@stellar/freighter-api`, which
  now says to use `@stellar/varial-sdk` instead (Freighter was renamed Varial this
  year). Freighter still works and is still getting bug fixes, but this should move.

## Running it

### Prerequisites

- Rust, with the wasm target: `rustup target add wasm32v1-none`
- Node 20+

You do **not** need the Stellar CLI. Deployment here goes through the JavaScript
SDK instead — see [A note on the Stellar CLI](#a-note-on-the-stellar-cli).

### Run the tests

```bash
cargo test
```

24 tests, no network needed. The one worth reading is
`full_cycle_pays_everyone_exactly_once` — it runs a three-member circle through all
three rounds and asserts that every member ends exactly where they started, and that
the contract is left holding nothing.

### Build the contract

```bash
npm run build:contract
```

### Deploy your own circle to testnet

```bash
npm install
npm run deploy
```

This creates and funds four testnet accounts from friendbot, uploads the wasm,
deploys the contract, opens a three-member circle in testnet XLM, has all three
join, starts it, has all three contribute, and releases round 1's pot. It prints
every transaction hash, and writes `web/.env` plus `.stellar/deployment.json`.

Testnet XLM is used because friendbot hands it to anyone. **Any Stellar asset
contract works** — point `token` at the USDC SAC address to run the circle in
dollars instead. That is a one-line change in `scripts/deploy.mjs`.

### A note on the Stellar CLI

`soroban-sdk` v30 refuses to build a contract unless it can see a Stellar CLI v30+,
which it detects through the `STELLAR_CLI_VERSION` environment variable that
`stellar contract build` normally sets. The CLI would not install on my machine —
building it from source needs `libdbus-1-dev` and then got OOM-killed — so
`npm run build:contract` sets that variable directly and calls `cargo` itself:

```
STELLAR_CLI_VERSION=30.1.0 cargo build --release --target wasm32v1-none -p ajo
```

The gate is a version check, not a build dependency, so the resulting wasm is the
same one `stellar contract build` would produce. If you have the CLI installed,
`stellar contract build` works too. Deployment then uses the JavaScript SDK
(`scripts/deploy.mjs`), which means Node is the only other thing you need.

### Run the web app

The deployed copy is at **https://plutodev1.github.io/ajo-stellar/** (built from
`docs/`, which is `web/dist` committed so that what is deployed sits beside the
source that produced it). To run it yourself:

```bash
cd web
npm install
npm run dev
```

Then open the printed URL. You will need [Freighter](https://www.freighter.app/)
set to **Testnet**. Without a wallet you can still read the book — reads are
simulated against a public account and cost nothing.

To point the app at your own deployment, set `web/.env`:

```
VITE_CONTRACT_ID=C...
VITE_READ_SOURCE=G...
VITE_ASSET_CODE=XLM
```

## Layout

```
contracts/ajo/src/lib.rs    the contract
contracts/ajo/src/test.rs   24 tests
scripts/deploy.mjs          upload the wasm, deploy + run a full circle on testnet
scripts/new-circle.mjs      start a circle from the uploaded wasm (same path the app uses)
scripts/verify.mjs          read the live circle back off the network
web/                        member-facing app (vanilla JS + Vite)
```

## Events

Every state change emits one: `joined`, `started`, `contributed`, `paid_out`,
`completed`, and `message`. Between them they are a complete replayable record of
the circle — who joined in what order, who paid which round, who collected what, and
what the members said about it — reconstructable without reading contract state.

## Built for Stellar Hacks: Full Orbit

Built during the hackathon, December 2026.

**Prior work, disclosed:** I previously built [AjoBook](https://github.com/plutodev1/ajobook),
a Solidity contract on Monad for collecting community dues. It shares the ajo
framing and the ledger metaphor in the UI, but it is a different mechanism — AjoBook
records contributions to a shared pot that a keeper withdraws, with no rotation and
no payout order. The rotating-circle logic here, the Rust contract, the tests, and
this app are all new work written during this hackathon. No code was carried over;
Soroban and Solidity share nothing to carry.

## Licence

MIT.
