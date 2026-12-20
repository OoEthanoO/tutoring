// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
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
    return Response.json(data);
  }));
  try {
    await act(async()=>root.render(<MeetingExercises classId="class" staff/>));
    await act(async()=>[...rootElement.querySelectorAll("button")].find(b=>b.textContent==="Start exercise")!.click());
    expect(rootElement.querySelector("form select")).toBeNull();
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
