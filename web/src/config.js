// The circle shown when you arrive with no circle chosen. Everything else is
// discovered from the URL (#c=<contract id>) or from circles you have created.
export const DEMO_CIRCLE =
  import.meta.env.VITE_CONTRACT_ID ||
  "CD5NHGBIBZWIIJFW2QWWYQQIF77LDEXMXRXVOSV6UXLHCLE6H6MP6K2Y";

// A circle that is still taking members, so a visitor has something they can
// actually do rather than only a running circle to look at.
export const OPEN_CIRCLE = "CBCP3IKAUHEFVUBGT3LLCQ7E2FFOTIUWRJKPYDX25NYY7SFWSQRLSKH7";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

// Soroban simulation needs *some* existing account to build against, even for a
// read. Reads change nothing and cost nothing, so a known funded testnet account
// is enough to let visitors browse a circle without a wallet.
export const READ_ONLY_SOURCE =
  import.meta.env.VITE_READ_SOURCE ||
  "GD6O7ZPMJAFIPI5QYO3MC3LFLEEH7Y5X6OX2ZHX5XCUGZYDS4A5LON74";

// The contract code is already uploaded to testnet, so making a new circle is a
// `create_contract` against this hash — no upload, and no factory contract.
export const WASM_HASH =
  "aa2fa4bd97698d1c9ede9dbced55117f8ae06592b8f172786e36586c8f762749";

// Testnet XLM as a Soroban token. Any Stellar asset contract works; this is the
// one everybody can get from friendbot.
export const TOKEN =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export const DECIMALS = 7;
export const ASSET_CODE = import.meta.env.VITE_ASSET_CODE || "XLM";

/// Demo billers for the "spend it" flow.
///
/// Read this before judging that section: these are **ordinary testnet accounts
/// I created**, not real billers. Paying one sends a real testnet XLM payment
/// with your reference in the memo — the transfer and the memo are genuine and
/// verifiable on the explorer. What does *not* happen is any airtime arriving on
/// a phone. There is no provider integration here and the UI says so.
///
/// It is in the app because collecting an ajo pot is not the end of the story —
/// the pot exists to be spent, usually on exactly these things — and because the
/// settlement half of a bill payment is the half a blockchain can actually do.
export const BILLERS = [
  { id: "airtime", label: "Airtime top-up", hint: "Phone number", account: "GBZGRHGW6CUSEPWH4AKH2BI6EXLP35EWQCSVEQADU3FOYDWC7ZP7GSBC" },
  { id: "electricity", label: "Electricity", hint: "Meter number", account: "GAILEOR5CR4JV3ZILSTXRY3Z34GQR3WMNUGRW7NUQW5ZA6ODL7QZP5VF" },
  { id: "water", label: "Water", hint: "Account number", account: "GD5CDD56HDR4IPLGC6NCGKK526LCNOJEF4EBZWZV5COMOYTAWP2L33NT" },
];
