import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { pythonLanguage } from "@codemirror/lang-python";
import type { SyntaxNode, Tree } from "@lezer/common";
import { moduleMembers, typeMembers } from "./pythonMembers";

export type SourceFile = { name: string; source: string };
type Program = { doc: string; tree: Tree; files: readonly SourceFile[] };
/** What stands before the dot: a built-in type, a Python module, one of the project's files, or a class in it. */
type Owner = { kind: "type"; name: string } | { kind: "module"; name: string } | { kind: "file"; program: Program } | { kind: "class"; program: Program; node: SyntaxNode };
type Binding = { name: string; from: number; value?: SyntaxNode | null; each?: boolean; owner?: Owner | null };

const kinds: Record<string, string> = { f: "function", c: "class", m: "namespace", v: "variable" };
const literals: Record<string, string> = { String: "str", FormatString: "str", ContinuedString: "str", ArrayExpression: "list", ArrayComprehensionExpression: "list",
  DictionaryExpression: "dict", DictionaryComprehensionExpression: "dict", SetExpression: "set", SetComprehensionExpression: "set", TupleExpression: "tuple" };
/** The type a call gives back, by the name of the function or method. */
const returns: Record<string, string> = {};
for (const [type, names] of Object.entries({
  str: "input str repr chr hex bin upper lower strip lstrip rstrip title capitalize replace join format center ljust rjust zfill swapcase casefold removeprefix removesuffix read readline dumps getcwd strftime isoformat group",
  int: "int len ord find index count randint randrange factorial floor ceil", float: "float sqrt uniform perf_counter",
  list: "list sorted split splitlines readlines listdir findall", dict: "dict loads load", set: "set union intersection difference", tuple: "tuple", file: "open",
  datetime: "now strptime", Counter: "Counter", deque: "deque", timedelta: "timedelta",
  Match: "search match fullmatch", Pattern: "compile", Task: "create_task", Future: "submit", Logger: "getLogger",
})) for (const name of names.split(" ")) returns[name] = type;

const has = (table: Record<string, string>, key: string) => Object.prototype.hasOwnProperty.call(table, key);
const type = (name: string): Owner => ({ kind: "type", name });
const text = (p: Program, node: SyntaxNode) => p.doc.slice(node.from, node.to);
function childrenOf(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) out.push(child);
  return out;
}

function moduleOwner(p: Program, name: string): Owner | null {
  if (name === "os.path") return type("path");
  const file = p.files.find(f => f.name === name + ".py");
  if (file) return { kind: "file", program: { doc: file.source, tree: pythonLanguage.parser.parse(file.source), files: [] } };
  return has(moduleMembers, name) ? { kind: "module", name } : null;
}

function memberOwner(owner: Owner | null, name: string): Owner | null {
  if (owner?.kind === "module") return owner.name === "os" && name === "path" ? type("path")
    : has(moduleMembers, owner.name + "." + name) ? { kind: "module", name: owner.name + "." + name } : has(typeMembers, name) ? type(name) : null;
  if (owner?.kind === "file") return lookup(owner.program, name, owner.program.doc.length, 1);
  return null;
}

function bindings(p: Program): Binding[] {
  const out: Binding[] = [];
  p.tree.iterate({ enter: ref => {
    const node = ref.node, kids = childrenOf(node);
    if (node.name === "ImportStatement") {
      const at = kids.findIndex(k => k.name === "import"), fromModule = kids[0]?.name === "from";
      const source = fromModule ? p.doc.slice(kids[0].to, kids[at]?.from ?? kids[0].to).trim() : "";
      let parts: string[] = [];
      let alias = "";
      const flush = () => {
        if (!parts.length) return;
        const name = parts.join(".");
        if (fromModule) out.push({ name: alias || name, from: node.from, owner: memberOwner(moduleOwner(p, source), name) });
        else out.push({ name: alias || parts[0], from: node.from, owner: moduleOwner(p, alias ? name : parts[0]) });
        parts = []; alias = "";
      };
      kids.slice(at + 1).forEach((kid, i, rest) => {
        if (kid.name === ",") flush();
        else if (kid.name === "VariableName") { if (rest[i - 1]?.name === "as") alias = text(p, kid); else parts.push(text(p, kid)); }
      });
      flush();
    } else if (node.name === "AssignStatement") {
      const op = kids.findIndex(k => k.name === "AssignOp");
      if (kids[0]?.name === "VariableName" && op > 0 && kids[op - 1].name !== ",") out.push({ name: text(p, kids[0]), from: node.from, value: kids[op + 1] });
    } else if (node.name === "WithStatement") {
      kids.forEach((kid, i) => { if (kid.name === "as" && kids[i + 1]?.name === "VariableName") out.push({ name: text(p, kids[i + 1]), from: node.from, value: kids[i - 1] }); });
    } else if (node.name === "ForStatement") {
      if (kids[1]?.name === "VariableName" && kids[2]?.name === "in") out.push({ name: text(p, kids[1]), from: node.from, value: kids[3], each: true });
    } else if (node.name === "ClassDefinition") {
      const name = node.getChild("VariableName");
      if (name) out.push({ name: text(p, name), from: node.from, owner: { kind: "class", program: p, node } });
    }
  } });
  return out;
}

/** The nearest earlier line that sets the name; a function may also use one set further down. */
function binding(p: Program, name: string, pos: number): Binding | undefined {
  const all = bindings(p).filter(b => b.name === name);
  return all.filter(b => b.from < pos && !(b.value && b.value.from <= pos && b.value.to >= pos)).pop() ?? all.find(b => b.from > pos);
}

function lookup(p: Program, name: string, pos: number, depth: number): Owner | null {
  const found = binding(p, name, pos);
  if (!found || depth > 8) return null;
  if (found.owner !== undefined) return found.owner;
  if (!found.value) return null;
  return found.each ? element(p, found.value, depth + 1, false) : infer(p, found.value, depth + 1);
}

/** What one item of a list, string, file or dictionary is. */
function element(p: Program, node: SyntaxNode, depth: number, values: boolean): Owner | null {
  if (depth > 8) return null;
  if (node.name === "VariableName") {
    const found = binding(p, text(p, node), node.from);
    if (found?.value && !found.each) return element(p, found.value, depth + 1, values);
  }
  if (node.name === "ArrayExpression" || node.name === "TupleExpression") {
    const first = childrenOf(node).find(k => !/^[[\](),]$/.test(k.name));
    return first ? infer(p, first, depth + 1) : null;
  }
  if (node.name === "DictionaryExpression") {
    const kids = childrenOf(node), colon = kids.findIndex(k => k.name === ":");
    const item = kids[colon + (values ? 1 : -1)];
    return colon > 0 && item ? infer(p, item, depth + 1) : null;
  }
  if (node.name === "CallExpression") {
    const called = text(p, node.firstChild!).split(".").pop()!;
    if (called === "range") return type("int");
    if (/^(split|splitlines|readlines|listdir|findall)$/.test(called)) return type("str");
    if (called === "finditer") return type("Match");
  }
  const owner = infer(p, node, depth + 1);
  return owner?.kind === "type" && (owner.name === "str" || owner.name === "file") ? type("str") : null;
}

function infer(p: Program, node: SyntaxNode, depth = 0): Owner | null {
  if (depth > 8) return null;
  if (has(literals, node.name)) return type(literals[node.name]);
  if (node.name === "Number") return type(/[.e]/i.test(text(p, node)) && !/^0x/i.test(text(p, node)) ? "float" : "int");
  if (node.name === "ParenthesizedExpression") return node.childAfter(node.from + 1) ? infer(p, node.childAfter(node.from + 1)!, depth + 1) : null;
  if (node.name === "VariableName") {
    const name = text(p, node);
    if (name === "self" || name === "cls") {
      for (let up = node.parent; up; up = up.parent) if (up.name === "ClassDefinition") return { kind: "class", program: p, node: up };
    }
    return lookup(p, name, node.from, depth + 1) ?? (!binding(p, name, node.from) && has(typeMembers, name) && /^(str|list|dict|set|tuple|int|float)$/.test(name) ? type(name) : null);
  }
  if (node.name === "MemberExpression") {
    const kids = childrenOf(node);
    const subscript = node.getChild("Subscript");
    if (subscript) return text(p, subscript).includes(":") ? infer(p, kids[0], depth + 1) : element(p, kids[0], depth + 1, true);
    const property = node.getChild("PropertyName");
    return property ? memberOwner(infer(p, kids[0], depth + 1), text(p, property)) : null;
  }
  if (node.name === "CallExpression") {
    const called = node.firstChild!;
    const owner = infer(p, called, depth + 1);
    if (owner?.kind === "class") return owner;
    const name = text(p, called).split(".").pop()!;
    if (called.name === "VariableName") {
      // A function the program defines itself may share a name with one of Python's.
      const own = p.tree.topNode.getChildren("FunctionDefinition").some(f => { const n = f.getChild("VariableName"); return n && text(p, n) === name; });
      if (own) return null;
    }
    if (name === "copy" && called.name === "MemberExpression") return infer(p, called.firstChild!, depth + 1);
    if (name === "today") return called.name === "MemberExpression" ? infer(p, called.firstChild!, depth + 1) : null;
    return has(returns, name) ? type(returns[name]) : owner?.kind === "type" ? owner : null;
  }
  if (node.name === "BinaryExpression") {
    const left = node.firstChild && infer(p, node.firstChild, depth + 1);
    return left?.kind === "type" && left.name === "str" ? left : null;
  }
  return null;
}

function options(owner: Owner): Completion[] {
  if (owner.kind === "type" || owner.kind === "module") {
    const list = owner.kind === "type" ? typeMembers[owner.name] : moduleMembers[owner.name];
    return (list ?? "").split(" ").filter(Boolean).map(item => ({ label: item.slice(1), type: kinds[item[0]] }));
  }
  const p = owner.program, found = new Map<string, string>();
  const add = (node: SyntaxNode | null | undefined, kind: string) => { if (node && !text(p, node).startsWith("_")) found.set(text(p, node), kind); };
  const body = owner.kind === "file" ? p.tree.topNode : owner.node.getChild("Body");
  for (let node of body ? childrenOf(body) : []) {
    let kind = "function";
    if (node.name === "DecoratedStatement") {
      // A property is read like an attribute, without brackets.
      if (/^@[\w.]*property\b/.test(text(p, node))) kind = "variable";
      node = node.lastChild!;
    }
    if (node.name === "FunctionDefinition") { const name = node.getChild("VariableName"); if (!name || !found.has(text(p, name))) add(name, kind); }
    else if (node.name === "ClassDefinition") add(node.getChild("VariableName"), "class");
    else if (node.name === "AssignStatement" && node.firstChild?.name === "VariableName") add(node.firstChild, "variable");
  }
  if (owner.kind === "class") owner.node.cursor().iterate(ref => {
    if (ref.name !== "AssignStatement") return;
    const target = ref.node.firstChild;
    if (target?.name === "MemberExpression" && target.firstChild && text(p, target.firstChild) === "self") add(target.getChild("PropertyName"), "variable");
  });
  return [...found].map(([label, kind]) => ({ label, type: kind }));
}

/** Lists what can follow a dot: math. gives sqrt, floor and so on. Says nothing when it cannot tell. */
export function completeMember(context: CompletionContext, files: readonly SourceFile[] = []): CompletionResult | null {
  const typed = context.matchBefore(/\.[A-Za-z_]?\w*$/);
  if (!typed) return null;
  const { state } = context;
  const inside = syntaxTree(state).resolveInner(context.pos, -1).name;
  if (inside === "Comment" || inside === "String" || inside === "FormatString" || inside === "Number") return null;
  const program: Program = { doc: state.doc.toString(), tree: ensureSyntaxTree(state, state.doc.length, 100) ?? syntaxTree(state), files };
  let node = program.tree.resolveInner(typed.from, -1);
  // The whole expression before the dot, not only its last word or bracket.
  while (node.parent && node.parent.to === typed.from && !["Script", "Body"].includes(node.parent.name) && !node.parent.name.endsWith("Statement")) node = node.parent;
  if (node.to !== typed.from || node.name === "Number") return null;
  let owner = infer(program, node);
  if (node.parent?.name === "Decorator") {
    // The parser keeps @pytest.mark.parametrize as separate names, so follow them one by one.
    const [first, ...rest] = childrenOf(node.parent).filter(k => k.name === "VariableName" && k.to <= typed.from);
    owner = rest.reduce((found, name) => memberOwner(found, text(program, name)), infer(program, first));
  }
  const list = owner ? options(owner) : [];
  return list.length ? { from: typed.from + 1, options: list, validFor: /^\w*$/ } : null;
}
