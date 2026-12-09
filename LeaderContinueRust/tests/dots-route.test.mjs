import test from "node:test";
import assert from "node:assert/strict";
import {parseConversationUrl,parseDotUrl} from "../extension/protocol.mjs";

const dot="https://chatgpt.com/dots/account_123~yesko-dot";
const invalid=[
  "https://chatgpt.com/dots",
  "https://chatgpt.com/dots/home",
  "https://chatgpt.com/dots/home/extra",
  "https://chatgpt.com/dots/account%2Fother~yesko",
  "https://evil.example/dots/account_123~yesko-dot",
  "https://chatgpt.com/dots/account_123~yesko-dot/extra",
  "https://chatgpt.com/dots/account~",
  "https://chatgpt.com/dots/account~~dot"
];
test("Dots DM has a separate identity, not a ChatGPT conversation UUID",()=>{
  const route=parseDotUrl(dot+"?src=sidebar#messages");
  assert.deepEqual(route,{id:"account_123~yesko-dot",project:null,kind:"dot",url:dot});
  assert.equal(parseConversationUrl(dot),null);
});
test("Dots landing, untrusted domains, and ambiguous dot identifiers fail closed",()=>{
  for(const u of invalid)assert.equal(parseDotUrl(u),null,u);
  assert.equal(parseDotUrl("https://chatgpt.com/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"),null);
});