/** Token amounts are whole numbers of ten-millionths. */
export const XLM = 10_000_000n;

/** 125000000n becomes "12.5". Shows cents, unless that would hide all there is. */
export function amount(units) {
  const whole = units / XLM;
  const part = String(units % XLM).padStart(7, '0').replace(/0+$/, '');
  const cents = part.slice(0, 2).replace(/0+$/, '');
  const shown = cents || whole ? cents : part;
  return shown ? `${whole}.${shown}` : String(whole);
}
