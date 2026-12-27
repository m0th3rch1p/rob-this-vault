//! SEP-40 peg circuit breaker. It only gates session keys; the owner's own
//! transfers never read the oracle.

use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol};

use crate::errors::VaultError;

pub const MAX_PRICE_AGE_SECS: u64 = 900;
pub const MAX_DEVIATION_BPS: i128 = 150;
const MAX_DECIMALS: u32 = 18;

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OracleConfig {
    pub oracle: Address,
    /// The asset whose price must hold at 1.00, e.g. `Other("USDC")`.
    pub asset: Asset,
    /// The decimals the feed must report.
    pub decimals: u32,
}

#[contractclient(name = "Sep40Client")]
#[allow(dead_code)]
trait Sep40 {
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
    fn decimals(e: Env) -> u32;
}

/// Fails closed on anything other than a fresh price within the peg band.
pub fn require_peg(e: &Env, config: &OracleConfig) -> Result<(), VaultError> {
    let client = Sep40Client::new(e, &config.oracle);

    let Ok(Ok(decimals)) = client.try_decimals() else {
        return Err(VaultError::OracleUnavailable);
    };
    if decimals != config.decimals || decimals > MAX_DECIMALS {
        return Err(VaultError::OracleDecimalsMismatch);
    }
    let Ok(Ok(data)) = client.try_lastprice(&config.asset) else {
        return Err(VaultError::OracleUnavailable);
    };
    let data = data.ok_or(VaultError::OraclePriceMissing)?;

    let now = e.ledger().timestamp();
    if data.timestamp > now {
        return Err(VaultError::OraclePriceFromFuture);
    }
    if now - data.timestamp > MAX_PRICE_AGE_SECS {
        return Err(VaultError::OraclePriceStale);
    }
    if data.price <= 0 {
        return Err(VaultError::OraclePriceNotPositive);
    }

    let peg = 10_i128.pow(decimals);
    // |price - peg| / peg > 150 bps, without division.
    let deviation = data
        .price
        .checked_sub(peg)
        .and_then(i128::checked_abs)
        .and_then(|d| d.checked_mul(10_000))
        .ok_or(VaultError::Overflow)?;
    if deviation > peg * MAX_DEVIATION_BPS {
        return Err(VaultError::OracleCircuitBreakerTripped);
    }
    Ok(())
}
