/** Our own wallets on the test network, for somebody without an address at hand. scripts/check-ledger.ts looks every day whether they still are what they are called. */
export const EXAMPLES = [
  { name: "A wallet with one key", address: "GCWFFJ2QPSYVFQ3BQ6XVUT7PBYC5KNPONTKFYPHRWN7ENRINCM6L4HGQ", verdict: "one-key" },
  { name: "A smart wallet with the latch", address: "CCSMM5CQ6U7D6MF7SEGQECTZED46FFF64CGAO73EBGWLX3CRDA5JTYTZ", verdict: "latched" },
  { name: "A vault from this app", address: "CD65L2FQNSAIAMFC45YLHHGLHLJ4XAKFNZWVNJVPAOQSH2ZHFY7IXQP5", verdict: "vault" },
] as const;
