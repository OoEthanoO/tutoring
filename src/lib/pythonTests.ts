import { unpack } from "./pythonProject";

const definesTests = /^[ \t]*(?:async[ \t]+)?def[ \t]+test\w*[ \t]*\(|^class[ \t]+Test\w*[ \t]*[:(]/m;

/**
 * The files Run tests hands to pytest. As on a computer, pytest only finds files named test_*.py or
 * *_test.py by itself. main.py cannot be renamed here, so it is named to pytest when it holds tests.
 */
export function testTargets(code: string): string[] {
  let files;
  try { files = unpack(code); } catch { return []; }
  return files.filter(({ name, source }) => (name === "main.py" || /^test_.*\.py$|_test\.py$/.test(name)) && definesTests.test(source)).map(f => f.name);
}
