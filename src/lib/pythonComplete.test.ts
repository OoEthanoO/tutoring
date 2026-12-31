import { CompletionContext } from "@codemirror/autocomplete";
import { python } from "@codemirror/lang-python";
import { EditorState } from "@codemirror/state";
import { expect, it } from "vitest";
import { completeMember, type SourceFile } from "./pythonComplete";

/** The names offered where | stands. */
function offered(source: string, files: SourceFile[] = []) {
  const pos = source.indexOf("|");
  const state = EditorState.create({ doc: source.replace("|", ""), extensions: python() });
  return completeMember(new CompletionContext(state, pos, false), files)?.options.map(o => o.label) ?? [];
}

it.each([
  ["import math\nmath.|", "sqrt"],
  ["import math\nmath.sq|", "sqrt"],
  ["import math\nprint(math.|)", "floor"],
  ["import math as m\nm.|\nprint(1)", "ceil"],
  ["import random, time\ntime.|", "sleep"],
  ["import os\nos.path.|", "join"],
  ["import datetime\ndatetime.datetime.|", "now"],
  ["from datetime import datetime\nd = datetime.now()\nd.|", "strftime"],
  ["from collections import Counter\nc = Counter('aab')\nc.|", "most_common"],
  ["'a'.|", "upper"],
  ["name = input('Name? ')\nname.|", "title"],
  ["input().strip().|", "split"],
  ["a = [1, 2]\na.|", "append"],
  ["d = {'a': 1}\nd.|", "items"],
  ["d = {'a': 'x'}\nd['a'].|", "upper"],
  ["s = 'hello'\ns[1:3].|", "upper"],
  ["words = 'a b'.split()\nwords[0].|", "upper"],
  ["with open('notes.txt') as f:\n    f.|", "readlines"],
  ["with open('notes.txt') as f:\n    for line in f:\n        line.|", "strip"],
  ["for w in 'a b'.split():\n    w.|", "upper"],
  ["def f():\n    a = []\n    a.|", "append"],
  ["import re\nre.|", "findall"],
  ["import re\nm = re.search(r'\\d', 'a1')\nm.|", "group"],
  ["import re\nfor m in re.finditer('a', 'aa'):\n    m.|", "span"],
  ["import asyncio\nasync def main():\n    await asyncio.|", "gather"],
  ["import asyncio\nasync def main():\n    async with asyncio.TaskGroup() as group:\n        group.|", "create_task"],
  ["import threading\nt = threading.Thread(target=print)\nt.|", "join"],
  ["from concurrent.futures import ThreadPoolExecutor\nwith ThreadPoolExecutor() as pool:\n    pool.|", "map"],
  ["import concurrent.futures\nconcurrent.futures.|", "ThreadPoolExecutor"],
  ["import pytest\npytest.|", "raises"],
  ["import pytest\n@pytest.mark.|", "parametrize"],
  ["from unittest.mock import Mock\napi = Mock()\napi.|", "assert_called_once"],
  ["from unittest import mock\nmock.|", "MagicMock"],
  ["from unittest.mock import patch\npatch.|", "object"],
  ["import functools\n@functools.|", "wraps"],
])("lists what fits in %j", (source, name) => expect(offered(source)).toContain(name));

it("lists what the project's own files and classes have", () => {
  const files = [{ name: "textutils.py", source: "LIMIT = 3\ndef shout(t):\n    inside = 1\n    return t\ndef _hidden(): pass\nclass Dog:\n    def bark(self): pass" }];
  expect(offered("import textutils\ntextutils.|", files)).toEqual(["LIMIT", "shout", "Dog"]);
  expect(offered("from textutils import Dog\nd = Dog()\nd.|", files)).toEqual(["bark"]);
  const dog = "class Dog:\n    def __init__(self, name):\n        self.name = name\n    def bark(self):\n        ";
  expect(offered(dog + "self.|")).toEqual(["bark", "name"]);
  expect(offered(dog + "pass\nd = Dog('Rex')\nd.|")).toEqual(["bark", "name"]);
});

it.each(["math.|", "x.|", "3.|", "# math.|", "import math\n'math.|'", "def f(a):\n    a.|", "import math\nmath|", "def input(): return 1\nx = input()\nx.|", "constructor.|", "import constructor\nconstructor.|"])(
  "says nothing when it cannot tell: %j", source => expect(offered(source)).toEqual([]));

it("lists a data class's fields, a property as a value, and what cls has", () => {
  const point = "@dataclass\nclass Point:\n    x: int\n    y: int = 0\n    @property\n    def size(self): return 1\n    @size.setter\n    def size(self, v): pass\n    @classmethod\n    def origin(cls):\n        ";
  expect(offered(point + "cls.|")).toEqual(["x", "y", "size", "origin"]);
  expect(offered(point + "pass\np = Point(1)\np.|")).toEqual(["x", "y", "size", "origin"]);
});
