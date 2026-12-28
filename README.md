# 📗 Ajo — a rotating savings circle on Stellar

A Soroban contract that runs an *ajo*: a fixed group, a fixed amount, and a pot
that goes to a different member every round until everyone has had a turn.

> **Status: working on testnet.** The contract is complete and tested. The web app
> covers the member's side of a circle. There are things it deliberately does not do
> yet — they are listed under [What is not done](#what-is-not-done), and I would
> rather you read that section than find out the hard way.

## Live on Stellar testnet

**Contract:** [`CBR6F3HFJD6DG6YV34H5NI7SJOL2AWIQSUPVT5M3RQ5X6Q2I6D3RXGZG`](https://stellar.expert/explorer/testnet/contract/CBR6F3HFJD6DG6YV34H5NI7SJOL2AWIQSUPVT5M3RQ5X6Q2I6D3RXGZG)
**Asset:** native XLM via its Stellar asset contract, `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`

A complete round of a three-member circle, each contributing 100 XLM, run end to
end. Every link is a real testnet transaction:

| Step | Transaction |
|---|---|
| Upload wasm | [`3c98b113…`](https://stellar.expert/explorer/testnet/tx/3c98b113f689a75b61eab675b78a607e2b77a17700562506c3dff1db54416f65) |
| Deploy contract | [`a7c5d722…`](https://stellar.expert/explorer/testnet/tx/a7c5d722c2cac63384af45098609e373348cf9e7f081f6b04f5f9f138c02e540) |
| Open the circle | [`5036f54f…`](https://stellar.expert/explorer/testnet/tx/5036f54f8a478d7b05f22f4ccace4ac79a14df73a69d96274189bb4ffc1f12df) |
| Ada joins | [`f0a9be06…`](https://stellar.expert/explorer/testnet/tx/f0a9be0630b8e3b3012499d0a202982e4c6966e58dad062ed3e2dbc0ff7da1a9) |
| Bola joins | [`a5ead5db…`](https://stellar.expert/explorer/testnet/tx/a5ead5db9be291029a7d32168d8068a704b29b15975c08462d5d874af989730c) |
| Chidi joins | [`e6d82303…`](https://stellar.expert/explorer/testnet/tx/e6d82303814c13b5fbf76606d5dd6083332b2fc8d9df8f6d8bb6d006c7de756d) |
| Circle starts | [`5b8b9ad6…`](https://stellar.expert/explorer/testnet/tx/5b8b9ad6aaaf1ee375046ebc6355d4a11fd6d83e29e5b456ba1f62a9668a6c62) |
| Ada contributes | [`e3f68849…`](https://stellar.expert/explorer/testnet/tx/e3f68849081393e85d87bcf34c5592dfa5796e06ba3ab31ffb6ec34d707f446f) |
| Bola contributes | [`e037b86a…`](https://stellar.expert/explorer/testnet/tx/e037b86ac133f29b7d3bbad298d63aab961d28da0acd66216e34af5e8c99a22e) |
| Chidi contributes | [`9ebd7875…`](https://stellar.expert/explorer/testnet/tx/9ebd7875d6d7a73469e111269dc2baf81bc2fc803e91e73b211efcf62283d729) |
| **Pot of 300 XLM released to Ada** | [`01f978e9…`](https://stellar.expert/explorer/testnet/tx/01f978e94868e576212b3af391144e66613e89151ccef5447b0c0915483f9ac3) |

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
  1. ada    GBVGFB…TUSX  ← already collected
  2. bola   GCODDS…V7FS
  3. chidi  GA2KPU…RR76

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
3. **`start`** — the admin freezes membership and opens round 1. A circle can start
   before it is full: six people who showed up should not be held hostage by two who
   didn't.
4. **`contribute`** — every member pays every round. Including the member collecting
   this round, and including members who already collected. That symmetry is the
   whole point — over a full cycle you put in exactly what you take out.
5. **`payout`** — once the round is fully funded, the pot goes to whoever's turn it
   is. **This call is unpermissioned**, because there is nothing to decide: the
   recipient is fixed by join order and the amount is fixed by the contribution. So
   nobody has to wait on the admin to be online to get paid.

The circle closes itself after the last member collects.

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
- **One circle per deployment.** Each circle is its own contract instance. A factory
  contract would be the obvious next step.
- **Admin is a single address.** Fine for a community treasurer; not fine for a large group.
- **Not audited.** Tested, not audited. Testnet only. Do not put real money in this.
- **The web app covers members, not setup.** Creating a circle is done from the
  command line (`npm run deploy`). The app lets members join, pay, and release.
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

16 tests, no network needed. The one worth reading is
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
contracts/ajo/src/test.rs   16 tests
scripts/deploy.mjs          deploy + run a full circle on testnet
scripts/verify.mjs          read the live circle back off the network
web/                        member-facing app (vanilla JS + Vite)
```

## Events

Every state change emits one: `joined`, `started`, `contributed`, `paid_out`,
`completed`. Between them they are a complete replayable record of the circle — who
joined in what order, who paid which round, who collected what — reconstructable
without reading contract state.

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
