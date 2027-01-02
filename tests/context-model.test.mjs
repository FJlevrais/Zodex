import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {context} from '../app/webview/assets/metrics.mjs';
for(const value of [
 {modelContextWindow:1000,last:{totalTokens:250}},
 {model_context_window:1000,last_token_usage:{total_tokens:250}},
 {token_usage:{context_window:1000,last_usage:{input_tokens:200,output_tokens:50}}},
 {contextWindow:1000,lastUsage:{prompt_tokens:250}},
]) assert.equal(context(value)?.percent,25);
assert.equal(context({modelContextWindow:1000,last:{totalTokens:null}}),null);
assert.equal(context({last:{totalTokens:250}}),null);
assert.equal(context({modelContextWindow:1000,total:{totalTokens:9000}}),null);
assert.equal(context({modelContextWindow:1000,last:{totalTokens:0}}).percent,0);
assert.equal(context({modelContextWindow:1000,last:{totalTokens:1100}}).remaining,0);
// Exercise the actual generated model label with an unavailable native model.
const composer=fs.readFileSync('app/webview/assets/composer-CQBq_Awk.js','utf8');
const start=composer.indexOf('(m.providerName?(0,Q.jsx)(');
assert.ok(start>0);
const end=composer.indexOf(',F?',start);
const expression=composer.slice(start,end);
const label=vm.runInNewContext(expression,{m:{providerName:'Xingchi API',model:'gpt-6-astra'},ee:{displayName:'Custom'},ne:false,B:null,Q:{jsx:(tag,props)=>({tag,...props})},bu:()=>{throw Error('Generic label must not be used')}});
assert.equal(label.children,'gpt-6-astra');
assert.equal(label.title,'gpt-6-astra');
const controls=fs.readFileSync('app/webview/assets/context-controls.mjs','utf8');
assert.ok(controls.includes('||normalizedContext(chat.latestTokenUsageInfo)||'));
assert.ok(controls.includes('const usage=normalizedContext(tokenUsage)'));
console.log('Passed: model name rendering, token formats, incomplete restored usage, zero usage, capacity limits, missing data, exclusion of cumulative totals.');
