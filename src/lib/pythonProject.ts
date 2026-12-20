// Keep submissions readable by Recorder and preserve exact UTF-16 offsets for comments.
export type SourceFile = {name: string; source: string};
export const validFilename = (name: string) => /^[A-Za-z_]\w{0,39}\.(py|txt|csv|json)$/.test(name);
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
export function pack(files: SourceFile[]) {
  return files.map(({name,source},index) => index ? divider + name + "\n" + source : source).join("");
}
