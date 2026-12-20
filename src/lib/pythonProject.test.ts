import { expect, it } from "vitest";
import { unpack, pack } from "./pythonProject";
import { intermediatePython } from "./intermediatePython";
import { hasPythonSyntaxErrors } from "./pythonSyntax";

it("provides four editable prompts for each unit, with no solutions",()=>{
  expect(intermediatePython).toHaveLength(40);
  intermediatePython.forEach(({title,prompt,starter},i)=>{
    expect(title.startsWith((11+Math.floor(i/4))+"."+(1+i%4)+":")).toBe(true);
    expect(prompt).not.toMatch(/Solution:|Homework Question/);
    expect(pack(unpack(starter??""))).toEqual(starter??"");
  });
});
it("preserves offsets and parses every module but excludes text files",()=>{
  const code = 'import mymath\n# %% file: notes.txt\ntext 🌟 (not Python!\n# %% file: mymath.py\ndef double(x): return x * 2\n';
  expect(pack(unpack(code))).toBe(code);
  expect(hasPythonSyntaxErrors(code)).toBe(false);
  expect(hasPythonSyntaxErrors(code+'bad(')).toBe(true);
  for(const name of ["../a.py","main.py","mymath.py","/tmp/test.py"]) expect(()=>unpack(code+"\n# %% file: "+name+"\n")).toThrow();
});
