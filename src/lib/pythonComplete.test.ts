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
