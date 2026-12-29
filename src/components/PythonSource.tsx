"use client";
import {useEffect, useRef} from "react";
import {EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection} from "@codemirror/view";
import {Annotation, Compartment, EditorState, Prec} from "@codemirror/state";
import {defaultKeymap, historyKeymap, history, indentWithTab} from "@codemirror/commands";
import {bracketMatching, indentUnit} from "@codemirror/language";
import {acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext} from "@codemirror/autocomplete";
import {python, pythonLanguage} from "@codemirror/lang-python";
import {oneDark} from "@codemirror/theme-one-dark";
import {canAutoFocus} from "@/lib/autoFocus";
import {completeMember} from "@/lib/pythonComplete";
import {divider, hidesDivider, type SourceFile} from "@/lib/pythonProject";

type Props={value:string; filename:string; limit:number; disabled:boolean; onEdit:(s:string)=>void; run:()=>void; warn:(s:string)=>void; autoFocus?:boolean; files?:readonly SourceFile[]};
/** Marks text put in by the page (a file the program saved, a loaded draft), which is not an edit to report back. */
const fromPage=Annotation.define<boolean>();
/** Tab takes the highlighted suggestion and Enter always starts a new line. With no list open, Tab indents. */
const suggestionKeys=Prec.highest(keymap.of([{key:"Tab",run:acceptCompletion},...completionKeymap.filter(k=>k.key!=="Enter")]));
const access=(disabled:boolean)=>[EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled)];
export default function PythonSource(props:Props) {
  const host=useRef<HTMLDivElement>(null);
  const view=useRef<EditorView|null>(null);
  const editing=useRef(new Compartment());
  const opened=useRef(props.autoFocus ? "" : props.filename);
  const current=useRef(props);
  useEffect(()=>{current.current=props;});
  const {filename,disabled,value}=props;
  useEffect(()=>{
    const runMain=()=>{current.current.run();return true;};
    const editor=new EditorView({
      parent:host.current!,
      doc:current.current.value,
      extensions:[
        lineNumbers(), history(), drawSelection(), highlightActiveLineGutter(), highlightActiveLine(),
        EditorView.contentAttributes.of({"aria-label":"Python editor • "+filename,spellcheck:"false",autocorrect:"off",autocapitalize:"off"}),
        editing.current.of(access(current.current.disabled)),
        EditorState.tabSize.of(4), indentUnit.of("    "),
        ...(filename.endsWith(".py")?[python(),bracketMatching(),closeBrackets(),
          // No waiting period: a quick Tab after the list opens must accept, not indent.
          autocompletion({defaultKeymap:false,interactionDelay:0}),suggestionKeys,
          pythonLanguage.data.of({autocomplete:(context:CompletionContext)=>completeMember(context,current.current.files)})]:[]),
        keymap.of([{key:"Mod-Enter",run:runMain},{key:"Ctrl-Enter",run:runMain},...closeBracketsKeymap,indentWithTab,...defaultKeymap,...historyKeymap]),
        oneDark,EditorView.theme({
          "&":{fontSize:"clamp(15px,1.2vw,18px)",backgroundColor:"#141c29"},
          ".cm-scroller":{overflow:"auto",maxHeight:"65dvh",fontFamily:"ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",lineHeight:"1.65"},
          // Height belongs on the content: blank space in the scroller ignores clicks.
          ".cm-content, .cm-gutter":{minHeight:"var(--editor-height, clamp(18rem,40dvh,42rem))"},
          ".cm-content":{padding:"12px 0"}, ".cm-gutters":{backgroundColor:"#141c29",color:"#95a3b8"},
          ".cm-line":{padding:"0 12px"}, ".cm-activeLine, .cm-activeLineGutter":{backgroundColor:"#213044"},
        }),
        EditorState.changeFilter.of(tr=>{
          if (!tr.docChanged) return true;
          if (tr.newDoc.length<=current.current.limit && !(filename==="main.py" ? tr.newDoc.toString().includes(divider) : hidesDivider(tr.newDoc.toString()))) return true;
          current.current.warn("Keep the project under 30,000 characters. Use + File to add files.");
          return false;
        }),
        EditorView.updateListener.of(update=>{if(update.docChanged && !update.transactions.some(tr=>tr.annotation(fromPage)))current.current.onEdit(update.state.doc.toString());}),
      ],
    });
    view.current=editor;
    // Opening another file means the person wants to type in it.
    if(opened.current!==filename && canAutoFocus()) editor.focus();
    opened.current=filename;
    return ()=>{view.current=null;editor.destroy();};
  },[filename]);
  useEffect(()=>{ view.current?.dispatch({effects:editing.current.reconfigure(access(disabled))}); },[filename,disabled]);
  useEffect(()=>{
    const editor=view.current;
    if(editor && editor.state.doc.toString()!==value) editor.dispatch({changes:{from:0,to:editor.state.doc.length,insert:value},filter:false,annotations:fromPage.of(true)});
  },[value]);
  return <div ref={host} className="min-w-0 overflow-hidden"/>;
}
