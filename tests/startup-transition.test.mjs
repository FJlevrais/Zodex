import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync('app/webview/assets/startup-guard.js','utf8');
const code=source.slice(source.indexOf('// Keep the outgoing splash'));
for (const reduced of [false,true]) {
  let callback,appended=0,removed=0;
  const clone={classList:{add(){}},setAttribute(){},addEventListener(){},remove(){removed++}};
  const loader={isConnected:true,cloneNode:()=>clone};
  const timers=[];
  vm.runInNewContext(code,{
    document:{querySelector:()=>loader,getElementById:()=>({}),body:{append(){appended++}}},
    matchMedia:()=>({matches:reduced}),
    MutationObserver:class {constructor(fn){callback=fn} observe(){} disconnect(){}},
    setTimeout(fn){timers.push(fn);return timers.length},clearTimeout(){}
  });
  if(reduced) {if(callback)throw Error('Reduced motion must skip the fade');continue}
  callback();if(appended)throw Error('Transition started before readiness');
  loader.isConnected=false;callback();if(appended!==1)throw Error('Missing exit transition');
  timers.at(-1)();if(removed!==1)throw Error('Missing overlay cleanup');
}
console.log('Passed: readiness detection, overlay cleanup, reduced motion.');
