import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { ranCleanly, type PythonRunResult } from "./pythonRunner";
import { hasPythonSyntaxErrors } from "./pythonSyntax";
import { testTargets } from "./pythonTests";

const file = (name: string, source: string) => `\n# %% file: ${name}\n${source}`;

it.each([
  ["def add(a, b): return a + b\n\ndef test_add():\n    assert add(1, 2) == 3", ["main.py"]],
  ["async def test_fetch(): pass", ["main.py"]],
  ["class TestBox:\n    def test_empty(self): pass", ["main.py"]],
  ["import shop" + file("shop.py", "def total(): pass") + file("test_shop.py", "def test_total(): pass"), ["test_shop.py"]],
  ["def test_a(): pass" + file("shop_test.py", "def test_b(): pass"), ["main.py", "shop_test.py"]],
  // pytest finds files by name, so tests in other files stay unfound, as on a computer.
  ["print(1)" + file("shop.py", "def test_total(): pass"), []],
  ["print(1)" + file("test_notes.txt", "def test_total(): pass"), []],
  ["print('def test_a():')\n# def test_a(): pass\nlatest = 1\ntest_a = 2", []],
  ["", []],
])("hands pytest the test files in %j", (code, names) => expect(testTargets(code)).toEqual(names));

it("pins the pytest packages the site serves", () => {
  const root = path.resolve(__dirname, "../..");
  const pins = [...readFileSync(path.join(root, "src/lib/pythonRunner.ts"), "utf8").matchAll(/\["(\/python\/[^"]+)", "([^"]+)"\]/g)];
  expect(pins.length).toBe(4);
  for (const [, name, integrity] of pins)
    expect("sha256-" + createHash("sha256").update(readFileSync(path.join(root, "public", name))).digest("base64")).toBe(integrity);
});

it("counts a finished program or passing tests as a clean run, but not a syntax check", () => {
  const result: PythonRunResult = { status: "ok", stdout: "", stderr: "", truncated: false };
  expect(ranCleanly({ code: "", mode: "run", result })).toBe(true);
  expect(ranCleanly({ code: "", mode: "test", result })).toBe(true);
  expect(ranCleanly({ code: "", mode: "check", result })).toBe(false);
  expect(ranCleanly({ code: "", mode: "test", result: { ...result, status: "tests-failed" } })).toBe(false);
  expect(ranCleanly(null)).toBe(false);
});

it.each([
  "@dataclass(frozen=True)\nclass Point:\n    x: int\n    y: float = 0.0",
  "class A:\n    @property\n    def x(self) -> int:\n        return 1\n    @x.setter\n    def x(self, value: int) -> None: ...",
  "async def main() -> None:\n    async with Lock() as lock, other:\n        async for row in rows():\n            await asyncio.sleep(1)\n    results = [await x async for x in gen()]",
  "def gen():\n    got = yield 1\n    yield from range(3)\n    return got",
  "with (open('a') as a, open('b') as b):\n    pass",
  "def first[T](items: list[T]) -> T | None: ...\ntype Names = list[str]\nclass Box[T]: ...",
  "match command.split():\n    case ['go', where] if where:\n        pass\n    case {'x': int(x), **rest} | Point(x=0):\n        pass\n    case _:\n        pass",
  "try:\n    pass\nexcept* ValueError as group:\n    pass",
  "def f(a, /, b, *, c: Callable[..., int] = len, **kw: str) -> dict[str, int]: ...",
  "print(f\"{name!r:>10} {x:.2f} {y=} {d['a']} {d[\"b\"]}\")\nif (n := len(a)) > 3: pass",
  "pattern = r\"(\\w+)@(\\w+\\.\\w+)\"",
])("accepts the advanced course's syntax: %j", code => expect(hasPythonSyntaxErrors(code)).toBe(false));
