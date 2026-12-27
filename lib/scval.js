// Small helpers for turning plain values into contract arguments.
import { Buffer } from 'buffer';
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';

export const address = (a) => Address.fromString(a).toScVal();
export const raw = (b) => xdr.ScVal.scvBytes(Buffer.from(b));
export const u32 = (n) => xdr.ScVal.scvU32(n);
export const u64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
export const i128 = (n) => nativeToScVal(BigInt(n), { type: 'i128' });
export const text = (s) => xdr.ScVal.scvString(s);
export const symbol = (s) => xdr.ScVal.scvSymbol(s);
export const list = (items) => xdr.ScVal.scvVec(items);

/** A contract struct: a map with its keys in alphabetical order. */
export const struct = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((key) => new xdr.ScMapEntry({ key: symbol(key), val: fields[key] })),
  );
