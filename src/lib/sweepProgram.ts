import { getAddress, type Address, type Hex } from 'viem';

// The EVM program that empties a Mass Smart Account (MSA). The owner calls `executeHyVMCall(program)` on the MSA,
// which delegatecalls the public HyVM contract: the HyVM interprets this bytecode with the MSA as `address(this)`.
//
// For each token, in order:
//   balance = token.balanceOf(address(this))          STATICCALL; must succeed and return exactly 32 bytes
//   if balance > 0:
//     token.transfer(destination, balance)            CALL; must succeed and return nothing or exactly ABI `true`
// then, with `sendNative`, sends the account's whole native balance to the destination (plain CALL with value, no
// data; accounts from the first factories do not wrap native coins into WETH before running the program).
// then STOP. Any failure REVERTs the whole transaction: nothing is half-sent.
//
// No storage write, no approval, no other call. The balance is read when the transaction executes, so the whole
// balance is sent even if it changed between review and signature. Only opcodes the HyVM implements are used (no
// PUSH0: the HyVM predates Shanghai). Hand-assembled so the code that moves funds stays short enough to review here;
// tests/sweep.fork.test.ts runs it against the real contracts on a local fork.
//
// Memory layout of a call: selector right-aligned in word 0x00 (calldata starts at 0x1c), arguments in words 0x20 and
// 0x40; return data at 0x80.

const OP = {
  STOP: 0x00,
  EQ: 0x14,
  ISZERO: 0x15,
  AND: 0x16,
  OR: 0x17,
  ADDRESS: 0x30,
  SELFBALANCE: 0x47,
  RETURNDATASIZE: 0x3d,
  POP: 0x50,
  MLOAD: 0x51,
  MSTORE: 0x52,
  JUMP: 0x56,
  JUMPI: 0x57,
  GAS: 0x5a,
  JUMPDEST: 0x5b,
  PUSH1: 0x60,
  PUSH2: 0x61,
  PUSH4: 0x63,
  PUSH20: 0x73,
  DUP1: 0x80,
  CALL: 0xf1,
  STATICCALL: 0xfa,
  REVERT: 0xfd,
} as const;

const BALANCE_OF = 0x70a08231;
const TRANSFER = 0xa9059cbb;

export const MAX_TOKENS_PER_SWEEP = 100;

class Asm {
  private bytes: number[] = [];
  private fixups: { at: number; label: string }[] = [];
  private labels = new Map<string, number>();

  op(...ops: number[]) {
    this.bytes.push(...ops);
    return this;
  }
  push1(v: number) {
    return this.op(OP.PUSH1, v & 0xff);
  }
  push4(v: number) {
    return this.op(OP.PUSH4, (v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }
  pushAddress(a: Address) {
    const hex = getAddress(a).slice(2);
    this.op(OP.PUSH20);
    for (let i = 0; i < 40; i += 2) this.bytes.push(parseInt(hex.slice(i, i + 2), 16));
    return this;
  }
  /** PUSH2 <label>, resolved by build(). */
  pushLabel(label: string) {
    this.op(OP.PUSH2, 0, 0);
    this.fixups.push({ at: this.bytes.length - 2, label });
    return this;
  }
  label(name: string) {
    if (this.labels.has(name)) throw new Error(`duplicate label ${name}`);
    this.labels.set(name, this.bytes.length);
    return this.op(OP.JUMPDEST);
  }
  /** Consumes the top of the stack; jumps to `revert` when it is zero. */
  require() {
    return this.op(OP.ISZERO).pushLabel('revert').op(OP.JUMPI);
  }
  build(): Hex {
    for (const { at, label } of this.fixups) {
      const pos = this.labels.get(label);
      if (pos === undefined) throw new Error(`missing label ${label}`);
      this.bytes[at] = (pos >> 8) & 0xff;
      this.bytes[at + 1] = pos & 0xff;
    }
    return `0x${this.bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}` as Hex;
  }
}

/** The sweep program for `tokens` (distinct ERC20 contracts) to `destination`. */
export function buildSweepProgram(tokens: Address[], destination: Address, { sendNative = false } = {}): Hex {
  const list = tokens.map((t) => getAddress(t));
  if (list.length === 0 && !sendNative) throw new Error('No token to send.');
  if (list.length > MAX_TOKENS_PER_SWEEP) throw new Error(`At most ${MAX_TOKENS_PER_SWEEP} tokens per transaction.`);
  if (new Set(list).size !== list.length) throw new Error('Duplicate token in the list.');
  const dest = getAddress(destination);
  if (/^0x0{40}$/i.test(dest)) throw new Error('Destination is the zero address.');

  const a = new Asm();
  list.forEach((token, i) => {
    // balanceOf(address(this)) -> 0x80
    a.push4(BALANCE_OF).push1(0x00).op(OP.MSTORE);
    a.op(OP.ADDRESS).push1(0x20).op(OP.MSTORE);
    a.push1(0x20).push1(0x80).push1(0x24).push1(0x1c).pushAddress(token).op(OP.GAS).op(OP.STATICCALL);
    a.require();
    a.op(OP.RETURNDATASIZE).push1(0x20).op(OP.EQ).require();
    a.push1(0x80).op(OP.MLOAD); // [balance]
    a.op(OP.DUP1).op(OP.ISZERO).pushLabel(`skip${i}`).op(OP.JUMPI); // [balance]

    // transfer(destination, balance)
    a.push1(0x40).op(OP.MSTORE); // mstore(0x40, balance) -> []
    a.push4(TRANSFER).push1(0x00).op(OP.MSTORE);
    a.pushAddress(dest).push1(0x20).op(OP.MSTORE);
    a.push1(0x20).push1(0x80).push1(0x44).push1(0x1c).push1(0x00).pushAddress(token).op(OP.GAS).op(OP.CALL);
    a.require();
    // ok = returndatasize == 0 || (returndatasize == 32 && mload(0x80) == 1)
    a.op(OP.RETURNDATASIZE).op(OP.ISZERO);
    a.op(OP.RETURNDATASIZE).push1(0x20).op(OP.EQ);
    a.push1(0x80).op(OP.MLOAD).push1(0x01).op(OP.EQ);
    a.op(OP.AND).op(OP.OR).require();
    a.pushLabel(`next${i}`).op(OP.JUMP);

    a.label(`skip${i}`).op(OP.POP);
    a.label(`next${i}`);
  });
  if (sendNative) {
    // if (selfbalance > 0) require(call(gas, destination, selfbalance, 0, 0, 0, 0))
    a.op(OP.SELFBALANCE).op(OP.ISZERO).pushLabel('end').op(OP.JUMPI);
    a.push1(0).push1(0).push1(0).push1(0).op(OP.SELFBALANCE).pushAddress(dest).op(OP.GAS).op(OP.CALL).require();
  }
  a.label('end');
  a.op(OP.STOP);
  a.label('revert').push1(0).push1(0).op(OP.REVERT);
  return a.build();
}
