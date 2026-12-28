// Defaults point at the circle already running on testnet, so a fresh clone works
// with no setup. `npm run deploy` writes a web/.env that overrides these to point
// at your own deployment.
export const CONTRACT_ID =
  import.meta.env.VITE_CONTRACT_ID ||
  "CCUZX4W52KA7UX47DK4PYWVW4IKCM46LVVUGS77F42OXKNAOX3MA3SVX";

export const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

// Soroban simulation needs *some* existing account to build against, even for a
// read. Reads change nothing and cost nothing, so a known funded testnet account
// is enough to let visitors browse the circle without a wallet.
export const READ_ONLY_SOURCE =
  import.meta.env.VITE_READ_SOURCE ||
  "GDAROBMY4LF5EUZW2NCOPDVCH23XOKQAN3CWMZO5QYZVSCTLTCLVW6R4";

// Decimals of the contribution asset. Stellar asset contracts use 7.
export const DECIMALS = 7;
export const ASSET_CODE = import.meta.env.VITE_ASSET_CODE || "XLM";
