import { expect, it } from "vitest";
import { mergeSaved, pack, pythonToCopy, unpack } from "./pythonProject";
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
it("turns files a program saved into tabs and names the ones that cannot be",()=>{
  const code='main\n# %% file: notes.txt\nold\n';
  const saved=mergeSaved(code,[{name:"notes.txt",source:"new\n"},{name:"high-scores.txt",source:"9\n"},{name:"empty.txt",source:""}]);
  expect(saved.skipped).toEqual([]);
  expect(unpack(saved.code)).toEqual([{name:"main.py",source:"main"},{name:"notes.txt",source:"new\n"},{name:"high-scores.txt",source:"9\n"},{name:"empty.txt",source:""}]);
  expect(mergeSaved(code,[{name:"notes.txt",source:"old\n"}])).toEqual({code,skipped:[]});
  const bad=[{name:"main.py",source:"x"},{name:"my notes.txt",source:"x"},{name:"trap.txt",source:"# %% file: a.txt\n"},{name:"long.txt",source:"x".repeat(30000)}];
  expect(mergeSaved(code,bad)).toEqual({code,skipped:bad.map(f=>f.name)});
  const many=Array.from({length:10},(_,i)=>({name:"f"+i+".txt",source:""}));
  expect(mergeSaved("main",many).skipped).toEqual(["f9.txt"]);
});
it("copies only the Python files, with main.py last",()=>{
  expect(pythonToCopy('print(1)\n')).toBe('print(1)\n');
  expect(pythonToCopy('print(1)\n# %% file: notes.txt\nsecret')).toBe('print(1)');
  expect(pythonToCopy('import helpers\n\n# %% file: notes.txt\nsecret\n# %% file: helpers.py\ndef greet():\n    return 1\n\n# %% file: a.json\n{}'))
    .toBe('# File: helpers.py\ndef greet():\n    return 1\n# File: main.py\nimport helpers\n');
});
it("preserves offsets and parses every module but excludes text files",()=>{
  const code = 'import mymath\n# %% file: notes.txt\ntext 🌟 (not Python!\n# %% file: mymath.py\ndef double(x): return x * 2\n';
  expect(pack(unpack(code))).toBe(code);
  expect(hasPythonSyntaxErrors(code)).toBe(false);
  expect(hasPythonSyntaxErrors(code+'bad(')).toBe(true);
  for(const name of ["../a.py","main.py","mymath.py","/tmp/test.py"]) expect(()=>unpack(code+"\n# %% file: "+name+"\n")).toThrow();
});
