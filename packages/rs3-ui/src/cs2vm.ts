import type { Cs2Script, Cs2Instruction } from "../../rs3-formats/src/cs2.ts";

/**
 * CS2 (ClientScript) interpreter for RS3 (NXT).
 *
 * A three-stack machine — int (number, 32-bit), string, and long (bigint) — matching
 * the RS3 type system (zwyz's "object" local/arg category is the string stack, as its
 * `push_string_local` pairing shows). The stacks are shared across `gosub` frames: a
 * caller pushes arguments, the callee pops them into its first locals on entry and
 * leaves its return values on the stacks, which is the CS2 calling convention.
 *
 * This core implements the pure opcodes (constants, locals, arithmetic, comparison
 * branches, switch, gosub/return, a few string ops). Everything else — the commands
 * that touch game state or the interface tree (`cc_*`, `if_*`, var get/set, `enum`,
 * `struct_param`, …) — is dispatched to an injected {@link Cs2Environment}, so the
 * engine stays game-agnostic and the UI/var behaviour is filled in separately. An
 * unimplemented command throws rather than silently desyncing the stacks.
 *
 * Framing is done by `decodeScript` (packages/rs3-formats/src/cs2.ts); this executes
 * the already-framed instructions.
 */

export class Cs2VmError extends Error {}

/**
 * Thrown by a command that needs data which is not loaded yet. The vm then stands just before that
 * command, so once the data is there `resume` carries on as if nothing happened. The command must not
 * have changed anything outside the vm before throwing.
 */
export class DataNotLoaded extends Error {}

export interface Cs2Environment {
  /** Resolve a script id to its decoded form, for `gosub_with_params`. */
  loadScript(id: number): Cs2Script;
  /**
   * Handle a non-core (command) opcode. The handler reads its inputs and writes its
   * outputs through the vm's stack methods. Must throw for opcodes it does not know.
   */
  command(instr: Cs2Instruction, vm: Cs2Vm): void;
  /**
   * Whether a command may throw `DataNotLoaded`. When given and false, the command runs without the stacks being
   * kept to put back, so it must never throw `DataNotLoaded`. Left out, every command can be put back.
   */
  mayWait?(instr: Cs2Instruction): boolean;
}

interface Frame { script: Cs2Script; ip: number; intLocals: number[]; stringLocals: string[]; longLocals: bigint[] }

const toInt = (v: number) => v | 0;

export class Cs2Vm {
  readonly intStack: number[] = [];
  readonly stringStack: string[] = [];
  readonly longStack: bigint[] = [];
  private frame!: Frame;
  private frames: Frame[] = [];
  private halted = false;
  private steps = 0;
  private readonly env: Cs2Environment;
  private readonly limits: { steps: number; depth: number };

  constructor(env: Cs2Environment, limits = { steps: 50_000_000, depth: 2_000 }) {
    this.env = env;
    this.limits = limits;
  }

  // --- stack access (also used by environment commands) ---
  pushInt(v: number) { this.intStack.push(toInt(v)); }
  popInt(): number { if (!this.intStack.length) throw new Cs2VmError("int stack underflow"); return this.intStack.pop()!; }
  pushString(v: string) { this.stringStack.push(v); }
  popString(): string { if (!this.stringStack.length) throw new Cs2VmError("string stack underflow"); return this.stringStack.pop()!; }
  pushLong(v: bigint) { this.longStack.push(BigInt.asIntN(64, v)); }
  popLong(): bigint { if (!this.longStack.length) throw new Cs2VmError("long stack underflow"); return this.longStack.pop()!; }

  /**
   * Run a script to completion and return whatever it left on the stacks. Every run starts with
   * empty stacks, so a script that threw or left values behind cannot affect the next one.
   */
  run(script: Cs2Script, args: { ints?: number[]; strings?: string[]; longs?: bigint[] } = {}) {
    this.intStack.length = this.stringStack.length = this.longStack.length = 0;
    for (const v of args.ints ?? []) this.pushInt(v);
    for (const v of args.strings ?? []) this.pushString(v);
    for (const v of args.longs ?? []) this.pushLong(v);
    this.frames = [];
    this.halted = false;
    this.frame = this.enter(script);
    this.steps = 0;
    return this.resume();
  }

  /** Carry on after `run` or `resume` threw {@link DataNotLoaded}. */
  resume() {
    while (!this.halted) {
      if (++this.steps > this.limits.steps) throw new Cs2VmError(`step limit ${this.limits.steps} exceeded`);
      this.step();
    }
    return { ints: [...this.intStack], strings: [...this.stringStack], longs: [...this.longStack] };
  }

  /** Where the vm is, innermost script first (for error messages). */
  trace(scriptId: (script: Cs2Script) => number | undefined): string {
    return [this.frame, ...[...this.frames].reverse()].map((f) => `${scriptId(f.script) ?? "?"}@${f.ip - 1}`).join(" < ");
  }

  /** Build a frame, popping the script's declared arguments off the stacks into its first locals. */
  private enter(script: Cs2Script): Frame {
    const f: Frame = {
      script, ip: 0,
      intLocals: new Array(script.localCounts.int).fill(0),
      stringLocals: new Array(script.localCounts.obj).fill(""),
      longLocals: new Array(script.localCounts.long).fill(0n),
    };
    for (let i = script.argCounts.long - 1; i >= 0; i--) f.longLocals[i] = this.popLong();
    for (let i = script.argCounts.obj - 1; i >= 0; i--) f.stringLocals[i] = this.popString();
    for (let i = script.argCounts.int - 1; i >= 0; i--) f.intLocals[i] = this.popInt();
    return f;
  }

  private doReturn() {
    const caller = this.frames.pop();
    if (!caller) this.halted = true;
    else this.frame = caller;
  }

  /** The stacks as they were before the command that runs now, kept in the same arrays each time: put back when its data is not loaded yet. */
  private readonly savedInt: number[] = [];
  private readonly savedStr: string[] = [];
  private readonly savedLong: bigint[] = [];

  /** A command of the environment; everything is put back as it was before it when its data is not loaded yet. */
  private command(instr: Cs2Instruction) {
    const { env } = this;
    if (env.mayWait && !env.mayWait(instr)) { env.command(instr, this); return; }
    copyInts(this.savedInt, this.intStack); copyStrings(this.savedStr, this.stringStack);
    if (this.longStack.length !== 0 || this.savedLong.length !== 0) copyLongs(this.savedLong, this.longStack);
    try { env.command(instr, this); }
    catch (e) {
      if (e instanceof DataNotLoaded) {
        this.frame.ip--;
        copyInts(this.intStack, this.savedInt); copyStrings(this.stringStack, this.savedStr);
        if (this.longStack.length !== 0 || this.savedLong.length !== 0) copyLongs(this.longStack, this.savedLong);
      }
      throw e;
    }
  }

  /** A script for `gosub_with_params`; loading it does not touch the stacks, so only the instruction is done again when it is not loaded yet. */
  private loadScript(id: number): Cs2Script {
    try { return this.env.loadScript(id); }
    catch (e) {
      if (e instanceof DataNotLoaded) this.frame.ip--;
      throw e;
    }
  }

  private step() {
    const f = this.frame;
    if (f.ip >= f.script.instructions.length) { this.doReturn(); return; }
    const instr = f.script.instructions[f.ip++];
    const o = instr.operand;
    switch (instr.name) {
      // constants
      case "push_constant_int": this.pushInt((o as { value: number }).value); return;
      case "push_long_constant": this.pushLong((o as { value: bigint }).value); return;
      case "push_constant_string":
        if (o.kind === "string") this.pushString(o.value);
        else if (o.kind === "long") this.pushLong(o.value);
        else if (o.kind === "int") this.pushInt(o.value);
        return;
      // locals
      case "push_int_local": this.pushInt(f.intLocals[(o as { value: number }).value]); return;
      case "pop_int_local": f.intLocals[(o as { value: number }).value] = this.popInt(); return;
      case "push_string_local": this.pushString(f.stringLocals[(o as { value: number }).value]); return;
      case "pop_string_local": f.stringLocals[(o as { value: number }).value] = this.popString(); return;
      case "push_long_local": this.pushLong(f.longLocals[(o as { value: number }).value]); return;
      case "pop_long_local": f.longLocals[(o as { value: number }).value] = this.popLong(); return;
      case "pop_int_discard": this.popInt(); return;
      case "pop_string_discard": this.popString(); return;
      case "pop_long_discard": this.popLong(); return;
      // int arithmetic (pop b, a; push a OP b) — 32-bit wrap
      case "add": { const b = this.popInt(), a = this.popInt(); this.pushInt(a + b); return; }
      case "sub": { const b = this.popInt(), a = this.popInt(); this.pushInt(a - b); return; }
      case "multiply": { const b = this.popInt(), a = this.popInt(); this.pushInt(Math.imul(a, b)); return; }
      case "divide": { const b = this.popInt(), a = this.popInt(); if (b === 0) throw new Cs2VmError("divide by zero"); this.pushInt(a / b); return; }
      case "modulo": { const b = this.popInt(), a = this.popInt(); if (b === 0) throw new Cs2VmError("modulo by zero"); this.pushInt(a % b); return; }
      case "pow": { const b = this.popInt(), a = this.popInt(); this.pushInt(Math.pow(a, b)); return; }
      case "and": { const b = this.popInt(), a = this.popInt(); this.pushInt(a & b); return; }
      case "or": { const b = this.popInt(), a = this.popInt(); this.pushInt(a | b); return; }
      // control flow
      case "branch": f.ip = (o as { target: number }).target; return;
      case "branch_if_true": if (this.popInt() !== 0) f.ip = (o as { target: number }).target; return;
      case "branch_if_false": if (this.popInt() === 0) f.ip = (o as { target: number }).target; return;
      case "branch_equals": case "branch_not":
      case "branch_less_than": case "branch_greater_than":
      case "branch_less_than_or_equals": case "branch_greater_than_or_equals": {
        const b = this.popInt(), a = this.popInt();
        if (compare(instr.name, a, b)) f.ip = (o as { target: number }).target;
        return;
      }
      case "long_branch_equals": case "long_branch_not":
      case "long_branch_less_than": case "long_branch_greater_than":
      case "long_branch_less_than_or_equals": case "long_branch_greater_than_or_equals": {
        const b = this.popLong(), a = this.popLong();
        if (compareLong(instr.name, a, b)) f.ip = (o as { target: number }).target;
        return;
      }
      case "switch": {
        const key = this.popInt();
        const table = f.script.switches[(o as { table: number }).table] ?? [];
        const hit = table.find((c) => c.value === key);
        if (hit) f.ip = instr.index + 1 + hit.offset;
        return;
      }
      case "gosub_with_params": {
        if (this.frames.length >= this.limits.depth) throw new Cs2VmError(`gosub depth ${this.limits.depth} exceeded`);
        const callee = this.loadScript((o as { value: number }).value);
        this.frames.push(f);
        this.frame = this.enter(callee);
        return;
      }
      case "return": this.doReturn(); return;
      // pure string ops
      case "join_string": {
        const n = (o as { value: number }).value;
        const parts: string[] = [];
        for (let i = 0; i < n; i++) parts.unshift(this.popString());
        this.pushString(parts.join(""));
        return;
      }
      case "tostring": { const radix = this.popInt(), v = this.popInt(); this.pushString(v.toString(radix >= 2 && radix <= 36 ? radix : 10)); return; }
      case "string_length": this.pushInt(this.popString().length); return;
      // everything else is a game/UI command
      default: this.command(instr); return;
    }
  }
}

// one copy for each kind of stack: a single generic one sees numbers, strings and bigints and V8 makes it slow for all three
function copyInts(to: number[], from: readonly number[]) {
  const n = from.length;
  if (to.length !== n) to.length = n;
  for (let i = 0; i < n; i++) to[i] = from[i];
}
function copyStrings(to: string[], from: readonly string[]) {
  const n = from.length;
  if (to.length !== n) to.length = n;
  for (let i = 0; i < n; i++) to[i] = from[i];
}
function copyLongs(to: bigint[], from: readonly bigint[]) {
  const n = from.length;
  if (to.length !== n) to.length = n;
  for (let i = 0; i < n; i++) to[i] = from[i];
}

function compare(name: string, a: number, b: number): boolean {
  switch (name) {
    case "branch_equals": return a === b;
    case "branch_not": return a !== b;
    case "branch_less_than": return a < b;
    case "branch_greater_than": return a > b;
    case "branch_less_than_or_equals": return a <= b;
    case "branch_greater_than_or_equals": return a >= b;
    default: throw new Cs2VmError(`bad int branch ${name}`);
  }
}

function compareLong(name: string, a: bigint, b: bigint): boolean {
  switch (name) {
    case "long_branch_equals": return a === b;
    case "long_branch_not": return a !== b;
    case "long_branch_less_than": return a < b;
    case "long_branch_greater_than": return a > b;
    case "long_branch_less_than_or_equals": return a <= b;
    case "long_branch_greater_than_or_equals": return a >= b;
    default: throw new Cs2VmError(`bad long branch ${name}`);
  }
}
