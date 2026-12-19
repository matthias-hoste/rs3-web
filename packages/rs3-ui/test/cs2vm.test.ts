import { test } from "node:test";
import assert from "node:assert/strict";
import { Cs2Vm, Cs2VmError, DataNotLoaded, type Cs2Environment } from "../src/cs2vm.ts";
import { decodeScript, opcodeTableFromEntries, type Cs2Script, type Cs2Instruction, type Cs2Operand } from "../../rs3-formats/src/cs2.ts";

const int = (value: number): Cs2Operand => ({ kind: "int", value });
const str = (value: string): Cs2Operand => ({ kind: "string", value });
const branch = (target: number): Cs2Operand => ({ kind: "branch", offset: 0, target });
const none: Cs2Operand = { kind: "byte", value: 0 };
const I = (index: number, name: string, operand: Cs2Operand = none): Cs2Instruction => ({ index, opcode: 0, name, operand });

function script(p: Partial<Cs2Script> & { instructions: Cs2Instruction[] }): Cs2Script {
  return {
    name: p.name ?? null,
    localCounts: p.localCounts ?? { int: 0, obj: 0, long: 0 },
    argCounts: p.argCounts ?? { int: 0, obj: 0, long: 0 },
    switches: p.switches ?? [],
    instructions: p.instructions,
  };
}

const noEnv: Cs2Environment = {
  loadScript: (id) => { throw new Cs2VmError(`no script ${id}`); },
  command: (i) => { throw new Cs2VmError(`unimplemented ${i.name}`); },
};

test("recursive gosub: factorial(5) = 120", () => {
  const FACT = 1;
  const fact = script({
    name: "fact", localCounts: { int: 1, obj: 0, long: 0 }, argCounts: { int: 1, obj: 0, long: 0 },
    instructions: [
      I(0, "push_int_local", int(0)),
      I(1, "push_constant_int", int(1)),
      I(2, "branch_greater_than", branch(5)), // if n > 1 -> 5, else fall through to base case
      I(3, "push_constant_int", int(1)),
      I(4, "return"),
      I(5, "push_int_local", int(0)),         // n (factor for the multiply)
      I(6, "push_int_local", int(0)),
      I(7, "push_constant_int", int(1)),
      I(8, "sub"),                            // n - 1
      I(9, "gosub_with_params", int(FACT)),   // fact(n-1)
      I(10, "multiply"),                      // n * fact(n-1)
      I(11, "return"),
    ],
  });
  const scripts = new Map([[FACT, fact]]);
  const env: Cs2Environment = { loadScript: (id) => scripts.get(id)!, command: noEnv.command };
  assert.deepEqual(new Cs2Vm(env).run(fact, { ints: [5] }).ints, [120]);
  assert.deepEqual(new Cs2Vm(env).run(fact, { ints: [1] }).ints, [1]);
});

test("switch jumps per case and falls through on no match", () => {
  const sw = script({
    localCounts: { int: 1, obj: 0, long: 0 }, argCounts: { int: 1, obj: 0, long: 0 },
    switches: [[{ value: 10, offset: 2 }, { value: 20, offset: 4 }]],
    instructions: [
      I(0, "push_int_local", int(0)),
      I(1, "switch", { kind: "switch", table: 0 }), // key 10 -> ip 4, key 20 -> ip 6, else -> ip 2
      I(2, "push_constant_int", int(-1)), I(3, "return"),
      I(4, "push_constant_int", int(100)), I(5, "return"),
      I(6, "push_constant_int", int(200)), I(7, "return"),
    ],
  });
  const vm = () => new Cs2Vm(noEnv);
  assert.deepEqual(vm().run(sw, { ints: [10] }).ints, [100]);
  assert.deepEqual(vm().run(sw, { ints: [20] }).ints, [200]);
  assert.deepEqual(vm().run(sw, { ints: [99] }).ints, [-1]);
});

test("comparison branch and locals: max(a, b)", () => {
  const max = script({
    localCounts: { int: 2, obj: 0, long: 0 }, argCounts: { int: 2, obj: 0, long: 0 },
    instructions: [
      I(0, "push_int_local", int(0)), I(1, "push_int_local", int(1)),
      I(2, "branch_greater_than", branch(5)), // a > b -> return a
      I(3, "push_int_local", int(1)), I(4, "return"),
      I(5, "push_int_local", int(0)), I(6, "return"),
    ],
  });
  assert.deepEqual(new Cs2Vm(noEnv).run(max, { ints: [3, 7] }).ints, [7]);
  assert.deepEqual(new Cs2Vm(noEnv).run(max, { ints: [9, 2] }).ints, [9]);
});

test("string ops: join_string, tostring, string_length", () => {
  const join = script({ instructions: [
    I(0, "push_constant_string", str("a")), I(1, "push_constant_string", str("b")),
    I(2, "push_constant_string", str("c")), I(3, "join_string", int(3)), I(4, "return"),
  ] });
  assert.deepEqual(new Cs2Vm(noEnv).run(join).strings, ["abc"]);

  // tostring is (value, radix) -> string; 42 base 10 = "42" (length 2).
  const len = script({ instructions: [
    I(0, "push_constant_int", int(42)), I(1, "push_constant_int", int(10)), I(2, "tostring"), I(3, "string_length"), I(4, "return"),
  ] });
  const r = new Cs2Vm(noEnv).run(len);
  assert.deepEqual(r.ints, [2]);
  assert.deepEqual(r.strings, []);

  // radix is honoured: 255 base 16 = "ff".
  const hex = script({ instructions: [
    I(0, "push_constant_int", int(255)), I(1, "push_constant_int", int(16)), I(2, "tostring"), I(3, "return"),
  ] });
  assert.deepEqual(new Cs2Vm(noEnv).run(hex).strings, ["ff"]);
});

test("commands dispatch to the environment; unknown commands throw", () => {
  const env: Cs2Environment = {
    loadScript: noEnv.loadScript,
    command: (instr, vm) => { if (instr.name === "clientoption_get") { vm.pushInt(777); return; } throw new Cs2VmError(`unimplemented ${instr.name}`); },
  };
  const ok = script({ instructions: [I(0, "clientoption_get"), I(1, "return")] });
  assert.deepEqual(new Cs2Vm(env).run(ok).ints, [777]);

  const bad = script({ instructions: [I(0, "if_settext", str("hi")), I(1, "return")] });
  assert.throws(() => new Cs2Vm(env).run(bad), /unimplemented if_settext/);
});

test("integration: bytes -> decodeScript -> run", () => {
  const u16 = (n: number) => [(n >>> 8) & 255, n & 255];
  const i32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const instr = [...u16(1), ...i32(42), ...u16(2), 0];           // push_constant_int 42; return
  const trailer = [...i32(2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; // count=2, six u16 counts = 0
  const data = Uint8Array.from([0, ...instr, ...trailer, 0, ...u16(1)]); // name null; switchCount 0; lastU16 = 1
  const table = opcodeTableFromEntries([
    { op: 1, name: "push_constant_int", enc: "int32" },
    { op: 2, name: "return", enc: "u8" },
  ]);
  const decoded = decodeScript(data, table);
  assert.equal(decoded.instructions.length, 2);
  assert.deepEqual(new Cs2Vm(noEnv).run(decoded).ints, [42]);
});

test("values left by a failed or unbalanced script do not reach the next run", () => {
  const vm = new Cs2Vm(noEnv);
  const failing = script({ instructions: [I(0, "push_constant_int", int(7)), I(1, "no_such_command")] });
  const unbalanced = script({ instructions: [I(0, "push_constant_int", int(8)), I(1, "return")] });
  const empty = script({ instructions: [I(0, "return")] });
  assert.throws(() => vm.run(failing), Cs2VmError);
  assert.deepEqual(vm.run(empty), { ints: [], strings: [], longs: [] });
  assert.deepEqual(vm.run(unbalanced).ints, [8]);
  assert.deepEqual(vm.run(empty).ints, []);
});

test("a command whose data is not loaded leaves all three stacks as they were, and resume carries on", () => {
  let loaded = false, calls = 0;
  const env: Cs2Environment = {
    loadScript: noEnv.loadScript,
    command(instr, vm) {
      if (instr.name !== "needs_data") return noEnv.command(instr, vm);
      calls++;
      const n = vm.popInt(), s = vm.popString(), l = vm.popLong(); // takes its inputs, then finds the data missing
      if (!loaded) { vm.pushInt(-1); throw new DataNotLoaded(); }
      vm.pushInt(n * 2); vm.pushString(s + "!"); vm.pushLong(l + 1n);
    },
  };
  const s = script({
    instructions: [
      I(0, "push_constant_int", int(9)),
      I(1, "push_long_constant", { kind: "long", value: 4n }),
      I(2, "push_constant_string", str("a")),
      I(3, "push_constant_int", int(21)),
      I(4, "needs_data"),
      I(5, "return"),
    ],
  });
  const vm = new Cs2Vm(env);
  assert.throws(() => vm.run(s), DataNotLoaded);
  assert.deepEqual([vm.intStack, vm.stringStack, vm.longStack], [[9, 21], ["a"], [4n]]);
  assert.throws(() => vm.resume(), DataNotLoaded); // still not there: put back again
  assert.deepEqual([vm.intStack, vm.stringStack, vm.longStack], [[9, 21], ["a"], [4n]]);
  loaded = true;
  assert.deepEqual(vm.resume(), { ints: [9, 42], strings: ["a!"], longs: [5n] });
  assert.equal(calls, 3);
});
