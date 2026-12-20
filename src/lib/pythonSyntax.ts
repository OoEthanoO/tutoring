import { parser } from "@lezer/python";

/** Defense-in-depth syntax parsing; this never executes Python on the server. */
export function hasPythonSyntaxErrors(code: string): boolean {
  let error = false;
  parser.parse(code).iterate({ enter(node) { if (node.type.isError) error = true; } });
  return error;
}
