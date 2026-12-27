/** The only file that knows which Stellar network is in use. */
import { DEPLOYMENT } from "./deployment";

export interface VaultNetwork {
  name: "testnet";
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  /** OpenZeppelin Relayer Channels (fee sponsorship). null = not used. */
  channels: { url: string; keyUrl: string | null } | null;
  contracts: {
    p256Verifier: string;
    webauthnVerifier: string;
    /** SHA-256 of the uploaded smart_vault.wasm, hex. Empty until it is deployed. */
    vaultWasmHash: string;
  };
  /** SEP-40 price feed the vault's session keys are checked against. */
  oracle: { contract: string; asset: { other: string }; decimals: number };
  dollar: { code: string; issuer: string; contract: string };
  explorer: string;
  /** Largest fee the fee account signs in a plain transaction, in stroops. */
  maxFeeStroops: number;
  /** Test network only: the most one action may cost through a fee bump. */
  feeBumpMaxStroops: number;
  ledgerSeconds: number;
}

export const DOLLAR_DECIMALS = 7;
export const STROOPS_PER_CENT = 10n ** BigInt(DOLLAR_DECIMALS - 2);

export const TESTNET: VaultNetwork = {
  name: "testnet",
  passphrase: "Test SDF Network ; September 2015",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  friendbotUrl: "https://friendbot.stellar.org",
  channels: { url: "https://channels.openzeppelin.com/testnet", keyUrl: "https://channels.openzeppelin.com/testnet/gen" },
  contracts: DEPLOYMENT,
  oracle: { contract: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", asset: { other: "USDC" }, decimals: 14 },
  // Circle's testnet USDC. It has no value; the testnet exchange sells it for friendbot XLM.
  dollar: {
    code: "USDC",
    issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    contract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  },
  explorer: "https://stellar.expert/explorer/testnet",
  maxFeeStroops: 20_000_000_000,
  feeBumpMaxStroops: 10_000_000_000,
  ledgerSeconds: 5,
};
