use soroban_sdk::{token::TokenClient, Address, Env, I256};

pub fn send(env: &Env, token: &Address, to: &Address, amount: i128) {
    TokenClient::new(env, token).transfer(&env.current_contract_address(), to, &amount);
}

/// Sends money, or reports that the receiver cannot take it. One closed
/// account must not hold up everybody else's refund.
pub fn try_send(env: &Env, token: &Address, to: &Address, amount: i128) -> bool {
    if amount == 0 {
        return true;
    }
    let me = env.current_contract_address();
    matches!(TokenClient::new(env, token).try_transfer(&me, to, &amount), Ok(Ok(())))
}

/// `amount * part / whole`, rounded down, without overflowing on the way.
pub fn portion(env: &Env, amount: i128, part: i128, whole: i128) -> i128 {
    if part == whole {
        return amount;
    }
    let wide = |n| I256::from_i128(env, n);
    wide(amount).mul(&wide(part)).div(&wide(whole)).to_i128().unwrap()
}
