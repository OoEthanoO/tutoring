import { unpack } from "./pythonProject";
import { parser } from "@lezer/python";

/** Defense-in-depth syntax parsing; this never executes Python on the server. */
export function hasPythonSyntaxErrors(code: string): boolean {
  try {
    return unpack(code).some(file => file.name.endsWith(".py") && invalid(file.source));
  } catch { return true; }
}

function invalid(code: string) {
  let error = false;
  parser.parse(code).iterate({ enter(node) { if (node.type.isError) error = true; } });
  return error;
}
