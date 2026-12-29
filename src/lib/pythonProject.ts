// Keep submissions readable by Recorder and preserve exact UTF-16 offsets for comments.
export type SourceFile = {name: string; source: string};
export const validFilename = (name: string) => /^\w[\w-]{0,39}\.(py|txt|csv|json|md|log)$/.test(name);
export const divider = "\n# %% file: ";
export function unpack(code: string): SourceFile[] {
  const [main,...rest] = code.split(divider);
  const files = [{name:"main.py",source:main}];
  for (const part of rest) {
    const end = part.indexOf("\n");
    const name = part.slice(0,end);
    if (end < 0 || !validFilename(name) || files.some(f => f.name === name) || files.length >= 10)
      throw new Error("Choose up to ten different filenames without spaces or folders.");
    files.push({name,source:part.slice(end+1)});
  }
  return files;
}
/** Whether a file's text would be mistaken for the start of another file once packed. */
export const hidesDivider = (source: string) => ("\n" + source).includes(divider);
/**
 * Puts the files a program left behind back into its project, so they show as tabs and the
 * next run starts with them. A file that cannot be a tab is named in `skipped`, not lost quietly.
 */
export function mergeSaved(code: string, saved: SourceFile[], maxLength = 30000): {code: string; skipped: string[]} {
  let files = unpack(code);
  const skipped: string[] = [];
  for (const {name,source} of saved) {
    const index = files.findIndex(f => f.name === name);
    if (index >= 0 && files[index].source === source) continue;
    const next = index < 0 ? [...files,{name,source}] : files.map((f,i) => i === index ? {name,source} : f);
    if (index === 0 || name === "main.py" || !validFilename(name) || hidesDivider(source) || next.length > 10 || pack(next).length > maxLength) skipped.push(name);
    else files = next;
  }
  return {code: pack(files), skipped};
}
/**
 * The project's Python as one text to paste elsewhere: modules first and main.py last, each under
 * a "# File:" line. A lone main.py is copied as it is. Text and data files are never included.
 */
export function pythonToCopy(code: string): string {
  const [main,...rest] = unpack(code);
  const modules = rest.filter(f => f.name.endsWith(".py"));
  if (!modules.length) return main.source;
  return [...modules,main].map(({name,source}) => "# File: " + name + "\n" + source.trim() + "\n").join("");
}
export function pack(files: SourceFile[]) {
  return files.map(({name,source},index) => index ? divider + name + "\n" + source : source).join("");
}
