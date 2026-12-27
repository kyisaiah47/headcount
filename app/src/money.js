/** Token amounts are whole numbers of ten-millionths. */
export const XLM = 10_000_000n;

/** 125000000n becomes "12.5". */
export function amount(units) {
  const whole = units / XLM;
  const part = String(units % XLM).padStart(7, '0').replace(/0+$/, '');
  return part ? `${whole}.${part.slice(0, 2)}` : String(whole);
}
