/** The only file that knows which Stellar network is in use. */
import { DEPLOYMENT } from "./deployment";

export interface VaultNetwork {
  name: "testnet";
  passphrase: string;
  rpcUrl: string;
  /** Asked while the first does not answer. See spare.ts. */
  spareRpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  /** OpenZeppelin Relayer Channels (fee sponsorship). null = not used. */
  channels: { url: string; keyUrl: string | null } | null;
  contracts: {
    p256Verifier: string;
    webauthnVerifier: string;
    /** SHA-256 of the uploaded smart_vault.wasm, hex. Empty until it is deployed. */
    vaultWasmHash: string;
    /** The add-on for wallets that exist already: one contract for all of them, with no way to change its code. */
    latch: string;
    latchWasmHash: string;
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
  spareRpcUrl: "https://soroban-rpc.testnet.stellar.gateway.fm",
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

/** Public servers of the real network. Only ever read from, by the wallet check: nothing here can send. */
export const MAINNET_READ = {
  passphrase: "Public Global Stellar Network ; September 2015",
  horizonUrl: "https://horizon.stellar.org",
  /** The second is asked when the first does not answer. */
  rpcUrls: ["https://mainnet.sorobanrpc.com", "https://rpc.lightsail.network"],
  explorer: "https://stellar.expert/explorer/public",
  dollar: { code: "USDC", issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", contract: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75" },
  nativeContract: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  /** What we put there on 31 December 2026: mainnet-robbery.json. The programs are the same as on testnet. */
  contracts: { vaultWasmHash: DEPLOYMENT.vaultWasmHash, latch: "CC3JUZ6BUMDD45LM5XF5QE5HIREQKGKVTI6L7W7FDXDPHVTGYSE52RPX" },
  /** Counted too when a contract holds them: Circle's euro, Paxos' dollar, and KALE, a coin that anybody can farm. */
  others: [
    { code: "EURC", issuer: "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2", contract: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV" },
    { code: "PYUSD", issuer: "GDQE7IXJ4HUHV6RQHIUPRJSEZE4DRS5WY577O2FY6YQ5LVWZ7JZTU2V5", contract: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2" },
    { code: "KALE", issuer: "GBDVX4VELCDSQ54KQJYTNHXAHFLBCA77ZY2USQBM4CSHTTV7DME7KALE", contract: "CB23WRDQWGSP6YPMY4UV5C4OW5CBTXKYN3XEATG7KJEZCXMJBYEHOUOV" },
  ],
} as const;
export const TESTNET_NATIVE_CONTRACT = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
