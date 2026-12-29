const {test}=require('node:test');
const assert=require('node:assert/strict');

class Element {
  constructor(tag,text=''){this.tagName=tag;this.textContent=text;this.children=[];this.attributes={};this.dataset={};this.isConnected=true}
  append(...items){this.children.push(...items)}
  setAttribute(key,value){this.attributes[key]=value}
}
test('context settings save independently, preserve model settings and remain optional after reload',async t=>{
  const values=new Map([['unrelated-settings','keep-this']]),events=[];
  const saved=Object.fromEntries(['document','localStorage','window'].map(key=>[key,Object.getOwnPropertyDescriptor(global,key)]));
  global.document={createElement:tag=>new Element(tag),createTextNode:text=>new Element('#text',text)};
  global.localStorage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
  // Not the top window: do not start UI timers or make HTTP calls in this test.
  global.window={dispatchEvent:event=>events.push(event.type)};
  t.after(()=>{for(const [key,value] of Object.entries(saved)){if(value===undefined)delete global[key];else Object.defineProperty(global,key,value)}});
  const {buildContextPreferences}=await import('../app/webview/assets/context-controls.mjs');
  const root=buildContextPreferences(),automatic=root.children[0].children[0],threshold=root.children[1],warnings=root.children[3].children[0];
  assert.equal(automatic.checked,false);assert.equal(warnings.checked,true);assert.equal(threshold.disabled,true);
  automatic.checked=true;automatic.onchange();
  assert.equal(threshold.disabled,false);assert.deepEqual(JSON.parse(values.get('zodex.context.v1')),{automatic:true,warnings:true,threshold:80});
  threshold.value='90';threshold.onchange();warnings.checked=false;warnings.onchange();
  const restored=buildContextPreferences();
  assert.equal(restored.children[0].children[0].checked,true);assert.equal(restored.children[1].value,90);assert.equal(restored.children[3].children[0].checked,false);
  assert.equal(values.get('unrelated-settings'),'keep-this');assert.equal(values.size,2);
  assert.ok(events.every(event=>event==='zodex-context-preferences'));
});
