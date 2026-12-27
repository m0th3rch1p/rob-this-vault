/** Every contract error code a refusal can carry, with its name in the contract source. */
export const ERROR_NAMES: Readonly<Record<number, string>> = {
  100: "InvalidKey", 101: "KeyInUse", 102: "KeyRevoked", 103: "UnauthorizedFreezeOnlyRule",
  104: "UnauthorizedUnfreezeRule", 105: "UnauthorizedRecoveryRule", 106: "UnknownRule", 107: "Frozen",
  108: "NoUnfreezePath", 109: "FreezeKeyLimit", 110: "FreezeKeyNotFound", 111: "GuardianCount",
  112: "RecoveryAlreadyPending", 113: "NoPendingRecovery", 114: "TimelockNotExpired", 115: "RecoveryPending",
  116: "SessionNotFound", 117: "SessionLimit", 118: "InvalidSessionGrant", 119: "SessionContextNotAllowed",
  120: "DestinationNotAllowed", 121: "InvalidAmount", 122: "PerTxCapExceeded", 123: "DailyCapExceeded",
  124: "SpendHistoryFull", 125: "OracleUnavailable", 126: "OraclePriceMissing", 127: "OraclePriceStale",
  128: "OraclePriceFromFuture", 129: "OraclePriceNotPositive", 130: "OracleDecimalsMismatch",
  131: "OracleCircuitBreakerTripped", 132: "Overflow", 133: "RecoveryTooSoon", 134: "ExceedsInstantCap",
  135: "OwnerExternalCallBlocked", 136: "QueueFull", 137: "SoloVetoBlocked", 138: "QueuedItemNotFound",
  139: "InvalidPolicy", 140: "CapNotLower", 141: "AlreadyProtected", 142: "QueuedItemExpired",
  143: "CosignerNotIndependent", 144: "FreezeKeyRequired",
  // OpenZeppelin stellar-accounts: smart account, WebAuthn verifier, P-256 verifier.
  3000: "ContextRuleNotFound", 3002: "UnvalidatedContext", 3003: "ExternalVerificationFailed",
  3004: "NoSignersAndPolicies", 3005: "PastValidUntil", 3006: "SignerNotFound", 3007: "DuplicateSigner",
  3008: "PolicyNotFound", 3009: "DuplicatePolicy", 3010: "TooManySigners", 3011: "TooManyPolicies",
  3012: "MathOverflow", 3013: "KeyDataTooLarge", 3014: "ContextRuleIdsLengthMismatch", 3015: "NameTooLong",
  3016: "UnauthorizedSigner", 3017: "DelegatedSignerIsContextContract", 3018: "SelfDelegatedSigner",
  3110: "SignaturePayloadInvalid", 3111: "ClientDataTooLong", 3112: "JsonParseError", 3113: "TypeFieldInvalid",
  3114: "ChallengeInvalid", 3115: "AuthDataFormatInvalid", 3116: "PresentBitNotSet", 3117: "VerifiedBitNotSet",
  3118: "BackupEligibilityAndStateNotSet", 3119: "KeyDataInvalid",
  3900: "SignaturePayloadInvalid", 3901: "KeyDataInvalid",
};

export function contractErrorCode(message: string): number | null {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  return m ? Number(m[1]) : null;
}
