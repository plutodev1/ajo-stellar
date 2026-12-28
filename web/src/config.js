// The circle shown when you arrive with no circle chosen. Everything else is
// discovered from the URL (#c=<contract id>) or from circles you have created.
export const DEMO_CIRCLE =
  import.meta.env.VITE_CONTRACT_ID ||
  "CCUZX4W52KA7UX47DK4PYWVW4IKCM46LVVUGS77F42OXKNAOX3MA3SVX";

// A circle that is still taking members, so a visitor has something they can
// actually do rather than only a running circle to look at.
export const OPEN_CIRCLE = "CBO5UZGZF4CH7KGCMKRRRLDFEUWEXRNBRETMZXVK3MUE4RJ6MOH7RILC";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

// Soroban simulation needs *some* existing account to build against, even for a
// read. Reads change nothing and cost nothing, so a known funded testnet account
// is enough to let visitors browse a circle without a wallet.
export const READ_ONLY_SOURCE =
  import.meta.env.VITE_READ_SOURCE ||
  "GDAROBMY4LF5EUZW2NCOPDVCH23XOKQAN3CWMZO5QYZVSCTLTCLVW6R4";

// The contract code is already uploaded to testnet, so making a new circle is a
// `create_contract` against this hash — no upload, and no factory contract.
export const WASM_HASH =
  "9f60db088f363d06163ed823bcbd14eb411b23d090fdfccbacf3793b91f0e3b3";

// Testnet XLM as a Soroban token. Any Stellar asset contract works; this is the
// one everybody can get from friendbot.
export const TOKEN =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export const DECIMALS = 7;
export const ASSET_CODE = import.meta.env.VITE_ASSET_CODE || "XLM";
