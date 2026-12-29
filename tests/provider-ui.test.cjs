const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../app/webview/assets',name),'utf8');
test('native reasoning/model menu includes saved providers, current selection, add and manage actions',async t=>{
  const source=read('provider-menu.mjs'),actions=[],old=global.window;
  global.window={zySelectProvider:async id=>actions.push(id),zyPicker:add=>actions.push(add?'add':'picker'),zyManageProviders:()=>actions.push('manage')};
  t.after(()=>{if(old===undefined)delete global.window;else global.window=old});
  const config={provider:{id:'custom',name:'Custom'},providers:[{id:'xingchiapi',name:'Xingchi API',baseUrl:'https://one.test/v1'},{id:'custom',name:'Custom',baseUrl:'https://two.test/v1'}]};
  const React={useState:()=>[config,()=>{}],useEffect:()=>{}},view={jsx:(type,props,key)=>({type,props,key})};
  const ProviderMenu=Function('React','view','Menu','Check',source.slice(source.indexOf('export function')).replace('export function','return function'))(React,view,{Item:'item',Title:'title',Separator:'separator'},'check');
  const menu=ProviderMenu({Submenu:'flyout',onClose:()=>actions.push('closed'),disabled:false});
  assert.equal(menu.type,'flyout');assert.equal(menu.props.label,'Provider · Custom');
  const items=menu.props.children.filter(item=>item.type==='item');
  assert.deepEqual(items.map(item=>item.props.children),['Xingchi API','Custom','Add custom provider…','Manage providers & models…']);
  assert.equal(items[1].props.RightIcon,'check');assert.equal(items[0].props.SubText,'https://one.test/v1');
  for(const item of [items[0],items[2],items[3]])item.props.onSelect();
  await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(actions,['closed','closed','closed','xingchiapi','add','manage']);
});
test('switching provider applies even identical model IDs without queuing or restarting a worker',async()=>{
  const source=read('picker.js'),start=source.indexOf('const trigger ='),end=source.indexOf('function remember(',start);
  const selected=[],messages=[];
  const manager={getCachedConversations:()=>[],getHasInProgressLocalConversation:()=>false,getHostId:()=> 'local',clearPrewarmedThreads:()=>messages.push('clear'),dispatchMessageFromView:(...args)=>messages.push(args)};
  const control={hostId:'local',modelProvider:'custom',model:'same-model',select:async id=>selected.push(id)};
  const env=vm.createContext({window:{zyloLocalManager:manager},loadConfig:async()=>({model:'same-model',provider:{id:'custom'}}),
    document:{querySelectorAll:()=>[{getClientRects:()=>[{}],zyModelControl:control}]},clearTimeout,setTimeout});
  vm.runInContext(source.slice(start,end),env);await env.window.zyApplyModels(true);
  assert.deepEqual(selected,['same-model']);assert.deepEqual(messages,['clear']);
  assert.ok(!source.includes('codex-app-server-restart'));assert.ok(!source.includes('pendingRefresh'));
});
test('composer model controls expose their conversation host and provider, with native config fallback',()=>{
  const source=read('composer-CQBq_Awk.js');
  const conversation=source.indexOf('const zyConversationProvider=a(Me,n);');
  const config=source.indexOf('const {data:zyComposerConfig}=a(Dr,g)',conversation);
  const effect=source.indexOf('(0,Z.useEffect)(()=>{if(j)return;const control=',config);
  assert.ok(conversation>0&&config>conversation&&effect>config);
  const bind=Function('a','Me','n','Dr','g','s','Z','j','m','h','P','E','o','document',
    source.slice(conversation,source.indexOf('let g;',conversation))+
    source.slice(config,source.indexOf('let{serviceTierSettings',config))+
    source.slice(effect,source.indexOf(',(0,Z.useEffect)(ge,_e)',effect))+';');
  for(const [hostId,conversationProvider,configProvider,authMethod,expected] of [
    ['remote-host','thread-provider','codex_vscode_copilot','copilot','thread-provider'],
    ['local','codex_vscode_copilot','custom','apikey','codex_vscode_copilot'],
    ['local',null,'codex_vscode_copilot','apikey','codex_vscode_copilot'],
    ['local',null,'custom','apikey','custom'],
    ['local',null,'custom','copilot','codex_vscode_copilot'],
    ['local',null,undefined,'copilot','codex_vscode_copilot']
  ]){
    const button={},selected=[],providerAtom={},configAtom={};let cleanup,dependencies;
    bind((atom,id)=>{if(atom===providerAtom){assert.equal(id,'active-chat');return conversationProvider}assert.equal(atom,configAtom);assert.equal(id.hostId,hostId);return {data:{model_provider:configProvider}}},
      providerAtom,'active-chat',configAtom,{hostId},{authMethod},{useEffect:(callback,deps)=>{cleanup=callback();dependencies=deps}},false,
      {model:'chat-model'},(model,effort)=>selected.push([model,effort]),'high',{current:{closest:()=>button}},{hostId},{});
    assert.equal(button.zyModelControl.hostId,hostId);assert.equal(button.zyModelControl.modelProvider,expected);
    assert.ok(dependencies.includes(hostId));assert.ok(dependencies.includes(expected));
    button.zyModelControl.select('chosen-model');assert.deepEqual(selected,[['chosen-model','high']]);
    cleanup();assert.equal(button.zyModelControl,undefined);
  }
});
test('remote and Copilot composers remain unchanged while provider changes update only the local manager',async()=>{
  const source=read('picker.js'),start=source.indexOf('const trigger ='),end=source.indexOf('function remember(',start);
  for(const metadata of [{hostId:'remote-host',modelProvider:'custom'},{hostId:'local',modelProvider:'codex_vscode_copilot'},{}]){
    for(const providerChanged of [false,true]){
      const selected=[],messages=[],control={...metadata,model:'remote-model',select:async id=>selected.push(id)};
      const manager={sendRequest:async(...args)=>messages.push(args),clearPrewarmedThreads:()=>messages.push('clear')};
      const env=vm.createContext({window:{zyloLocalManager:manager},loadConfig:async()=>({model:'local-model',provider:{id:'custom'}}),
        document:{querySelectorAll:()=>[{getClientRects:()=>[],zyModelControl:{hostId:'local',modelProvider:'custom',select:async id=>selected.push(id)}},{getClientRects:()=>[{}],zyModelControl:control}]}});
      vm.runInContext(source.slice(start,end),env);await env.window.zyApplyModels(providerChanged);
      assert.deepEqual(selected,[]);assert.equal(control.model,'remote-model');
      assert.deepEqual(JSON.parse(JSON.stringify(messages)),[['config/batchWrite',{
        edits:[{keyPath:'model',value:'local-model',mergeStrategy:'upsert'}],filePath:null,expectedVersion:null,reloadUserConfig:true
      }],...providerChanged?['clear']:[]]);
    }
  }
});
test('packaged request hooks and native Provider entry are syntax-valid and idempotent',async()=>{
  const {spawnSync}=require('node:child_process');
  const script="import sys,json;sys.path.insert(0,'installer');from package import ROOT,prepare_module;names=['webview/assets/thread-context-inputs-B6tQCr7t.js','webview/assets/model-and-reasoning-dropdown-Dck20oeZ.js'];out={};\nfor name in names:\n data=prepare_module(name,(ROOT/'app'/name).read_bytes());assert prepare_module(name,data)==data;out[name]=data.decode('utf8')\nprint(json.dumps(out))";
  const generated=spawnSync('py',['-B','-c',script],{cwd:path.join(__dirname,'..'),encoding:'utf8',maxBuffer:8*1024*1024});
  assert.equal(generated.status,0,generated.stderr);const modules=JSON.parse(generated.stdout);
  for(const [name,code] of Object.entries(modules)){
    const syntax=spawnSync(process.execPath,['--check','--input-type=module'],{input:code,encoding:'utf8'});
    assert.equal(syntax.status,0,name+': '+syntax.stderr);
  }
  const thread=modules['webview/assets/thread-context-inputs-B6tQCr7t.js'];
  const start=thread.indexOf('async sendRequest(e,t,n){t=await zxProviderRequest'),end=thread.indexOf('emitRequestStartedEvent(e){',start);
  assert.ok(start>0&&end>start);
  const Client=Function('zxProviderRequest','zxProviderResult','return class Client {'+thread.slice(start,end)+'}') (async(host,method,params)=>({...params,modelProvider:host==='local'?'custom':'unchanged'}),(_host,_method,_params,result)=>result);
  const calls=[],client=new Client();Object.assign(client,{hostId:'local',dispatchMessage:(...args)=>calls.push(args),emitRequestStartedEvent(){},createRequest:(method,params)=>({request:{method,params},promise:Promise.resolve('ok')})});
  await client.sendRequest('thread/resume',{threadId:'old-chat'});await client.prewarmThreadStart({model:'exact-model'});
  assert.equal(calls[0][1].request.params.modelProvider,'custom');assert.equal(calls[1][1].request.params.modelProvider,'custom');
  assert.ok(modules['webview/assets/model-and-reasoning-dropdown-Dck20oeZ.js'].includes('T.jsx(zxProviderMenu,{Submenu:D'));
});
test('custom-provider model menus never refill an empty catalog with Xingchi or another provider’s cached models',()=>{
  const source=read('model-list-filter-BOpqDcyc.js'),events={},storage=new Map([['zylo-connected-models','gpt-6.3-astra'],['zylo-model-provider','xingchiapi']]);
  const env=vm.createContext({window:{addEventListener:(event,callback)=>events[event]=callback},localStorage:{getItem:key=>storage.get(key)||null},Date});
  vm.runInContext(source.slice(0,source.indexOf('export {')),env);
  events['zylo-catalog']({detail:{provider:{id:'custom'},models:[],model:'',enabledModels:''}});
  assert.deepEqual([...env.zyloEnabledIds()],[]);
  events['zylo-catalog']({detail:{provider:{id:'custom'},models:['my-exact-model'],model:'my-exact-model',enabledModels:'my-exact-model'}});
  assert.deepEqual([...env.zyloEnabledIds()].map(model=>model.id),['my-exact-model']);
});
