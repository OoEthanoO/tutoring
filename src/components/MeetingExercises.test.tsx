// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { expect, it, vi } from "vitest";
import MeetingExercises from "./MeetingExercises";
import type { ExerciseState } from "@/lib/classExercises";

it("publishes a custom question when the optional catalog is unavailable", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const rootElement=document.createElement("div");
  document.body.append(rootElement);
  const root=createRoot(rootElement);
  const data:ExerciseState={classId:"class",courseTitle:"Python",classTitle:"Tuples",startsAt:new Date().toISOString(),currentQuestionId:null,
    questions:[],submissions:[],serverNow:Date.now(),canSubmit:false,announced:false,link:""};
  const sent:Record<string,unknown>[]=[];
  vi.stubGlobal("fetch",vi.fn(async (_url:string, opts?:RequestInit) => {
    if (opts?.method==="POST") sent.push(JSON.parse(String(opts.body)));
    // Everyone but the bank's owner is refused, which must stay invisible.
    if (_url.includes("outline")) return Response.json({error:"refused"},{status:403});
    return Response.json(data);
  }));
  try {
    await act(async()=>root.render(<MeetingExercises classId="class" staff/>));
    await act(async()=>[...rootElement.querySelectorAll("button")].find(b=>b.textContent==="Start exercise")!.click());
    expect(rootElement.querySelector("form select")).toBeNull();
    expect(rootElement.textContent).not.toContain("refused"); expect(rootElement.textContent).not.toContain("Could not load");
    expect(rootElement.querySelector("input[type=file]")).toBeNull();
    const prompt=rootElement.querySelector<HTMLTextAreaElement>('textarea[placeholder="Paste or type what students should solve."]')!;
    expect(prompt.value).toBe("");
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(prompt,"Create a tuple.\nPrint its last item.");
      prompt.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await act(async()=>rootElement.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({action:"publish",language:"python",prompt:"Create a tuple.\nPrint its last item.",allowErrors:false});
  } finally {
    await act(async()=>root.unmount()); rootElement.remove(); vi.unstubAllGlobals();
  }
});

it("starts other subjects on a written answer, without the Python bank, and can still switch", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div"); document.body.append(host); const root=createRoot(host);
  const data:ExerciseState={classId:"class",courseTitle:"Grade 7 English",classTitle:"Poems",startsAt:new Date().toISOString(),currentQuestionId:null,
    questions:[],submissions:[],serverNow:Date.now(),canSubmit:false,announced:false,link:""};
  const sent:Record<string,unknown>[]=[], urls:string[]=[];
  vi.stubGlobal("fetch",vi.fn(async (url:string,opts?:RequestInit)=>{
    urls.push(url);
    if(opts?.method==="POST") sent.push(JSON.parse(String(opts.body)));
    return Response.json(url.includes("outline") ? [{title:"Loops",prompt:"Loop"}] : data);
  }));
  const click=(name:string)=>act(async()=>[...host.querySelectorAll("button")].find(b=>b.textContent===name)!.click());
  try {
    await act(async()=>root.render(<MeetingExercises classId="class" staff/>));
    await click("Start exercise");
    expect(host.textContent).not.toContain("Python errors"); expect(host.textContent).not.toContain("Python practice");
    expect(urls.some(u=>u.includes("outline"))).toBe(false);
    const prompt=host.querySelector<HTMLTextAreaElement>("form textarea")!;
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(prompt,"What is the theme?");
      prompt.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await click("Python");
    expect(host.querySelector("form select")).not.toBeNull(); expect(prompt.value).toBe("What is the theme?");
    await click("Written answer");
    expect(host.querySelector("form select")).toBeNull();
    await act(async()=>host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true})));
    expect(sent[0]).toMatchObject({action:"publish",language:"text",prompt:"What is the theme?",allowErrors:false});
  } finally { await act(async()=>root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("opens the longest-waiting answer, keeps drafts, moves on after grading and controls the timer", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.createElement("div"); document.body.append(host);
  const root=createRoot(host), at=Date.now();
  const answer=(id:string,name:string,seconds:number)=>({id,question_id:"q1",student_id:name,studentName:name,attempt:1,answer:"print('"+name+"')\nprint(2)",
    status:"pending" as const,feedback:"",code_comments:[],submitted_at:new Date(at+seconds*1000).toISOString(),graded_at:null});
  const data:ExerciseState={classId:"class",courseTitle:"Python",classTitle:"Loops",startsAt:new Date(at).toISOString(),currentQuestionId:"q1",
    questions:[{id:"q1",class_id:"class",number:1,prompt:"Print it",language:"python",opened_at:new Date(at-1000).toISOString(),closes_at:new Date(at+600000).toISOString(),stopped_at:null}],
    submissions:[answer("s2","Student B",2),answer("s1","Student A",1)],serverNow:at,canSubmit:false,announced:false,link:"",pythonReady:true};
  const sent:Record<string,unknown>[]=[];
  vi.stubGlobal("fetch",vi.fn(async (_url:string,opts?:RequestInit)=>{
    if(opts?.method==="POST") {
      const body=JSON.parse(String(opts.body)); sent.push(body);
      if(body.action==="grade") Object.assign(data.submissions.find(s=>s.id===body.submissionId)!,{status:body.status,feedback:body.feedback,code_comments:body.comments});
      if(body.action==="stop") data.questions[0].stopped_at=new Date(at+240000).toISOString();
    }
    return Response.json(data);
  }));
  const button=(name:string)=>[...host.querySelectorAll("button")].find(b=>b.textContent===name)!;
  const student=(name:string)=>[...host.querySelectorAll<HTMLButtonElement>('[aria-label="Students"] button')].find(b=>b.textContent!.includes(name))!;
  const click=(b:HTMLButtonElement)=>act(async()=>b.click());
  const feedback=()=>[...host.querySelectorAll("label")].find(l=>l.textContent!.startsWith("Overall feedback"))!.querySelector("textarea")!;
  const type=(field:HTMLTextAreaElement,value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  try {
    await act(async()=>root.render(<MeetingExercises classId="class" staff/>));
    expect(host.querySelector("h4")!.textContent).toBe("Student A");
    expect(button("Return for revision").disabled).toBe(true);
    await type(feedback(),"Nice start");
    await click(student("Student B"));
    expect(feedback().value).toBe("");
    await click(student("Student A"));
    expect(feedback().value).toBe("Nice start");
    // A comment that was typed but never added is still sent.
    const editor=EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async()=>editor.dispatch({selection:{anchor:0,head:5}}));
    await type(host.querySelector<HTMLTextAreaElement>(".border-emerald-600 textarea")!,"Use a loop");
    await click(button("Return for revision"));
    expect(sent.at(-1)).toMatchObject({action:"grade",submissionId:"s1",status:"incorrect",feedback:"Nice start",comments:[{start:0,end:5,text:"Use a loop"}]});
    expect(host.querySelector("h4")!.textContent).toBe("Student B");
    await click(button("Mark perfect"));
    expect(host.textContent).toContain("All caught up");
    await click(button("+5 min"));
    expect(sent.at(-1)).toEqual({action:"timer",questionId:"q1",addSeconds:300});
    await click(button("Stop timer"));
    await click(button("Resume timer"));
    expect(sent.at(-1)).toEqual({action:"reopen",questionId:"q1",durationSeconds:360});
  } finally { await act(async()=>root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
