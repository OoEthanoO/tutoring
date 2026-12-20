import { describe, expect, it } from "vitest";
import { hasPythonSyntaxErrors } from "./pythonSyntax";
import { exerciseCommentsValid } from "./classExercises";

describe("non-executing Python syntax checks", () => {
  it("accepts intermediate course syntax", () => {
    expect(hasPythonSyntaxErrors("class Task:\n    def __init__(self, name):\n        self.name = name\nwith open('notes.txt', 'w') as handle:\n    handle.write(str({x for x in range(3)}))\n")).toBe(false);
  });
  it("flags malformed statements without executing source", () => {
    expect(hasPythonSyntaxErrors("def broken(\n    print('hi')")).toBe(true);
    expect(hasPythonSyntaxErrors("raise RuntimeError('runtime only')")).toBe(false);
  });
  it("validates anchored ranges against the submitted snapshot", () => {
    const source="x🌟y\n";
    expect(exerciseCommentsValid([{start:1,end:3,text:"Note"}],source)).toBe(true);
    expect(exerciseCommentsValid([{start:2,end:3,text:"Split"}],source)).toBe(false);
    expect(exerciseCommentsValid([{start:0,end:99,text:"Overflow"}],source)).toBe(false);
  });
});
