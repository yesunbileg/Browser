import test from "node:test";
import assert from "node:assert/strict";
import {lastUserAndFinal} from "../extension/protocol.mjs";

const user=(id)=>({id,author:{role:"user"},content:{content_type:"text",parts:["continue"]},status:"finished_successfully",end_turn:true,recipient:"all",channel:null,metadata:{}});
const recap=(id)=>({id,author:{role:"assistant"},content:{content_type:"reasoning_recap",content:"summary"},status:"finished_successfully",end_turn:false,recipient:"all",channel:null,metadata:{}});
const final=(id,parts)=>({id,author:{role:"assistant"},content:{content_type:"text",parts},status:"finished_successfully",end_turn:true,recipient:"all",channel:"final",metadata:{}});
const actual=(msgs)=>({conversation_id:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",current_node:msgs.at(-1)?.id,messages:msgs,page_info:{has_previous_page:false,has_next_page:false}});

test("real live ChatGPT messages array: last completed assistant final is nonempty",()=>{
 const messages=[user("qa-bootstrap"),{id:"system",author:{role:"system"},content:{content_type:"text",parts:[""]}},recap("recap"),final("answer",["QA_READY"])];
 assert.deepEqual(lastUserAndFinal(actual(messages),"qa-bootstrap"),{kind:"nonempty",user:"qa-bootstrap",messageId:"answer"});
});
test("real array: a fully completed blank textual final stops",()=>{
 assert.deepEqual(lastUserAndFinal(actual([user("u"),recap("recap"),final("a",["","  "])]),"u"),{kind:"empty",user:"u",messageId:"a"});
});
test("real array: recap without final remains pending, not empty",()=>{
 const v=lastUserAndFinal(actual([user("u"),recap("recap")]),"u");
 assert.equal(v.kind,"pending");
});
test("real array: no final for latest user must not reuse previous reply",()=>{
 const v=lastUserAndFinal(actual([user("old"),final("previous",["done"]),user("new"),recap("working")]),"new");
 assert.equal(v.kind,"pending");
});
test("real array: expected user ID mismatch cannot trigger a new continue",()=>{
 const v=lastUserAndFinal(actual([user("old"),final("done",["prior"])]),"new");
 assert.equal(v.kind,"other-user");
});
test("real array: rich final part cannot be classified as empty",()=>{
 const v=lastUserAndFinal(actual([user("u"),final("a",[{image:"some-image"}])]),"u");
 assert.equal(v.kind,"nonempty");
});
test("real array: incomplete final must not be declared complete",()=>{
 const v=lastUserAndFinal(actual([user("u"),{...final("a",["partial"]),end_turn:false,status:"in_progress"}]),"u");
 assert.equal(v.kind,"pending");
});
test("real array: paginated slice missing its user is unknown, not a duplicate",()=>{
 const d=actual([recap("recap"),final("a",["answer"])]);
 d.page_info.has_previous_page=true;
 assert.equal(lastUserAndFinal(d,"u").kind,"unknown");
});
