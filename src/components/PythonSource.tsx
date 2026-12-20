"use client";
import {useEffect, useRef} from "react";
import {EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection} from "@codemirror/view";
import {EditorState} from "@codemirror/state";
import {defaultKeymap, historyKeymap, history, indentWithTab} from "@codemirror/commands";
import {bracketMatching, indentUnit} from "@codemirror/language";
import {autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap} from "@codemirror/autocomplete";
import {python} from "@codemirror/lang-python";
import {oneDark} from "@codemirror/theme-one-dark";

type Props={value:string; filename:string; limit:number; disabled:boolean; onEdit:(s:string)=>void; run:()=>void; warn:(s:string)=>void};
export default function PythonSource(props:Props) {
  const host=useRef<HTMLDivElement>(null);
  const view=useRef<EditorView|null>(null);
  const current=useRef(props);
  useEffect(()=>{current.current=props;});
  const {filename,disabled,value}=props;
  useEffect(()=>{
    const editor=new EditorView({
      parent:host.current!,
      doc:current.current.value,
      extensions:[
        lineNumbers(), history(), drawSelection(), highlightActiveLineGutter(), highlightActiveLine(),
        EditorView.contentAttributes.of({"aria-label":"Python editor • "+filename,spellcheck:"false",autocorrect:"off",autocapitalize:"off"}),
        EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled),
        EditorState.tabSize.of(4), indentUnit.of("    "),
        ...(filename.endsWith(".py")?[python(),bracketMatching(),closeBrackets(),autocompletion()]:[]),
        keymap.of([{key:"Mod-Enter",run:()=>{current.current.run();return true;}},...closeBracketsKeymap,...completionKeymap,indentWithTab,...defaultKeymap,...historyKeymap]),
        oneDark,EditorView.theme({
          "&":{fontSize:"clamp(15px,1.2vw,18px)",backgroundColor:"#141c29"},
          ".cm-scroller":{overflow:"auto",minHeight:"clamp(18rem,40dvh,42rem)",maxHeight:"65dvh",fontFamily:"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",lineHeight:"1.65"},
          ".cm-content":{padding:"12px 0"}, ".cm-gutters":{backgroundColor:"#141c29",color:"#95a3b8"},
          ".cm-line":{padding:"0 12px"}, ".cm-activeLine, .cm-activeLineGutter":{backgroundColor:"#213044"},
        }),
        EditorState.changeFilter.of(tr=>{
          if (!tr.docChanged) return true;
          if (tr.newDoc.length<=current.current.limit && !tr.newDoc.toString().includes("\n# %% file: ")) return true;
          current.current.warn("Keep the project under 30,000 characters. Use + File to add files.");
          return false;
        }),
        EditorView.updateListener.of(update=>{if(update.docChanged)current.current.onEdit(update.state.doc.toString());}),
      ],
    });
    view.current=editor;
    return ()=>{view.current=null;editor.destroy();};
  },[filename,disabled]);
  useEffect(()=>{
    const editor=view.current;
    if(editor && editor.state.doc.toString()!==value) editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:value},filter:false});
  },[value]);
  return <div ref={host} className="min-w-0 overflow-hidden"/>;
}
