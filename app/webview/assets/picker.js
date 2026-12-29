(()=>{
  const API = 'http://127.0.0.1:47831';
  const routing = import('./provider-routing.mjs');
  window.zyAssertProviderIdle = async () => (await routing).assertProviderIdle(window.zyloLocalManager);
  window.zyWithProviderSwitch = async action => {
    const release=(await routing).beginProviderSwitch(window.zyloLocalManager);
    try{return await action()}finally{release()}
  };
  const MODEL_LABEL = {
    'gpt-6.3-astra': 'GPT-6.3 Astra',
    'gpt-6.2-astra': 'GPT-6.2 Astra',
    'gpt-6-astra': 'GPT-6 Astra',
    'gpt-6.2-sol': 'GPT-6.2 Sol',
    'gpt-6.1-sol': 'GPT-6.1 Sol',
    'gpt-6-sol': 'GPT-6 Sol'
  };
  function el(tag, attrs = {}, children = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (v !== undefined && v !== null) n.setAttribute(k, v);
    }
    for (const c of children) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    return n;
  }
  function modelLabel(m) { return MODEL_LABEL[m] || m || 'Model'; }
  function field(label, control) {
    return el('div', { class: 'zy-field' }, [el('label', { class: 'zy-label', text: label }), control]);
  }
  async function loadConfig(){
    const response=await fetch(API+'/config');
    if(!response.ok)throw Error('Could not refresh the model list.');
    const data=await response.json();
    localStorage.setItem('zylo-connected-models',data.models.join(','));
    localStorage.setItem('zylo-enabled-models',data.enabledModels);
    localStorage.setItem('zylo-model-provider',data.provider.id);
    window.dispatchEvent(new CustomEvent('zylo-catalog',{detail:{model:data.model,models:data.models,enabledModels:data.enabledModels,provider:data.provider}}));
    return data;
  }
  const trigger = '[data-codex-intelligence-trigger]';
  const composerControl = () => {
    const control=Array.from(document.querySelectorAll(trigger)).find(b=>b.getClientRects().length)?.zyModelControl;
    return control?.hostId==='local' && control.modelProvider!=='codex_vscode_copilot' ? control : undefined;
  };
  window.zyApplyModels = async function(providerChanged=false) {
    const data = await loadConfig();
    const manager = window.zyloLocalManager;
    const control = composerControl();
    if (control && (providerChanged || control.model !== data.model)) await control.select(data.model);
    else if (manager) await manager.sendRequest('config/batchWrite', {
      edits:[{keyPath:'model', value:data.model, mergeStrategy:'upsert'}],
      filePath:null, expectedVersion:null, reloadUserConfig:true
    });
    // Every local thread uses the same relay. The next explicit turn selects
    // this connection's model, so no queued or unacknowledged worker restart.
    if(providerChanged)manager?.clearPrewarmedThreads?.();
  };
  function remember(provider,id) {
    try {
      const recent = JSON.parse(localStorage.getItem('zy-recent') || '[]');
      localStorage.setItem('zy-recent',JSON.stringify([[provider,id],...recent.filter(([p,m])=>p!==provider||m!==id)].slice(0,6)));
    } catch {}
  }
  async function activate(data,provider,model) {
    const same=provider.id===data.provider.id;
    const save=async()=>{
    const enabled=new Set(data.enabledModels.split(','));enabled.add(model);
    const body=same?{model,provider:{id:provider.id},enabledModels:[...enabled].join(',')}:{...provider,model};
    const response=await fetch(API+(same?'/config':'/connect'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok)throw Error((await response.json().catch(()=>null))?.error||'Could not save the provider and model. Reopen the menu and try again.');
    remember(provider.id,model);await window.zyApplyModels(!same);
    };
    return same?save():window.zyWithProviderSwitch(save);
  }
  window.zySelectProvider=async function(id) {
    const data=await loadConfig(),provider=data.providers.find(p=>p.id===id);
    if(!provider)throw Error('Provider no longer exists. Reopen Providers & models.');
    if(id===data.provider.id)return window.zyPicker();
    await activate(data,provider,provider.model);
    window.__zyToast?.('Switched to '+provider.name+' / '+modelLabel(provider.model)+'.');
  };
  window.zyManageProviders=()=>providerForm(false);
  window.zyPicker = async function(add = false, requestedModel) {
    if(add) return providerForm(true);
    if(document.getElementById('zy-picker')) return;
    const dialog=el('dialog',{id:'zy-picker','aria-label':'Select model'});
    const style=el('style',{text:`
      #zy-picker.zy-menu{padding:0;width:min(680px,94vw);height:min(600px,82vh);font-size:var(--text-sm,13px);line-height:1.4;overflow:hidden}
      .zy-menu header{display:flex;align-items:center;gap:8px;height:42px;padding:0 12px 0 16px;border-bottom:1px solid var(--color-token-border);color:var(--color-token-description-foreground)}
      .zy-menu input{background:none;color:var(--color-token-foreground);outline:none;border:none;flex:1;min-width:0;font:inherit;caret-color:var(--color-token-focus-border)}
      .zy-menu input::placeholder{color:var(--color-token-description-foreground)}
      .zy-menu button{display:flex;align-items:center;border:none;background:none;color:inherit;cursor:pointer;font:inherit;border-radius:6px}
      .zy-menu header button{justify-content:center;width:24px;height:26px}
      .zy-menu header button:hover,.zy-menu .zy-point{background:var(--color-token-list-hover-background);color:var(--color-token-foreground)}
      .zy-results{height:calc(100% - 43px);overflow:auto;scrollbar-width:thin;scrollbar-color:var(--color-token-scrollbar-slider-background) transparent;padding:0 6px 12px;box-sizing:border-box}
      .zy-results h3{font-size:12px;font-weight:500;color:var(--color-token-description-foreground);margin:16px 30px 5px}
      .zy-results button{width:100%;min-height:34px;padding:0 10px;gap:6px;text-align:left}
      .zy-results b{font-weight:550;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      .zy-results small{color:var(--color-token-text-secondary);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .zy-results em{font-size:11px;font-style:normal;background:var(--color-token-list-hover-background);border:1px solid var(--color-token-border);border-radius:4px;padding:0 4px;color:var(--color-token-text-secondary)}
      .zy-results i{width:14px;flex:none;font-style:normal;color:var(--color-token-text-link-foreground);font-weight:600}
      .zy-results .zy-tail{margin-left:auto;visibility:hidden;color:var(--color-token-text-secondary);white-space:nowrap;font-size:12px}
      .zy-results .zy-point .zy-tail{visibility:visible}
    `});
    dialog.className='zy-menu';
    const icon=path=>el('span',{html:`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="${path}"/></svg>`});
    const search=el('input',{placeholder:'Search models',autocomplete:'off',spellcheck:'false','aria-label':'Search models',autofocus:''});
    const list=el('div',{class:'zy-results',role:'listbox','aria-label':'Models'});
    const action=(label,path,add)=>el('button',{title:label,'aria-label':label,onclick:()=>{dialog.close();dialog.remove();providerForm(add)}},[icon(path)]);
    dialog.append(style,el('header',{},[icon('M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6'),search,action('Add provider','M12 4v16M4 12h16',true),action('Manage providers and models','M3 6h10m6 0h2M3 17h3m6 0h9M19 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M12 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',false)]),list);
    document.body.append(dialog);dialog.onclose=()=>dialog.remove();dialog.showModal();search.focus();
    dialog.onclick=e=>{if(e.target===dialog && !dialog.matches(':hover'))dialog.close()};
    let rows=[], cursor=-1, data, active, saving=false;
    function point(i,scroll=true){
      if(!rows.length)return;
      rows[cursor]?.classList.remove('zy-point');cursor=(i+rows.length)%rows.length;
      rows[cursor].classList.add('zy-point');
      search.setAttribute('aria-activedescendant',rows[cursor].id);
      if(scroll)rows[cursor].scrollIntoView({block:'nearest'});
    }
    const message=text=>list.replaceChildren(el('h3',{role:'status',text}));
    async function choose(p,id){
      if(saving)return;
      const same=p.id===data.provider.id;
      if(same&&id===active){dialog.close();return}
      saving=true;
      try{
        await activate(data,p,id);
        dialog.close();
      }catch(e){message(e.message);saving=false}
    }
    function render(){
      if(!data||saving)return;
      const q=search.value.trim().toLowerCase();
      rows=[];cursor=-1;list.replaceChildren();list.scrollTop=0;
      function group(title,items,recent=false){
        let first=true;
        for(const [p,id] of items){
          if(!p?.models.includes(id))continue;
          const label=modelLabel(id);
          if(q&&!(label+' '+id+' '+p.name).toLowerCase().includes(q))continue;
          if(first){list.append(el('h3',{text:title}));first=false}
          const checked=p.id===data.provider.id&&active===id;
          const i=rows.length;
          const b=el('button',{role:'option',id:'zy-model-'+i,'aria-selected':String(checked),title:p.name+' / '+id,tabindex:'-1',onmousemove:()=>point(i,false),onclick:()=>choose(p,id)},[el('i',{text:checked?'✓':''}),el('b',{text:label})]);
          if(recent)b.append(el('small',{text:p.name}));
          if(id.endsWith(':free'))b.append(el('em',{text:'Free'}));
          b.append(el('span',{class:'zy-tail',text:(id===p.model?'Default  ':'')+'›'}));
          rows.push(b);list.append(b);
        }
      }
      let recent=[];try{recent=JSON.parse(localStorage.getItem('zy-recent')||'[]')}catch{}
      if(!q)group('Recent',recent.map(([key,id])=>[data.providers.find(p=>p.id===key),id]),true);
      for(const p of data.providers)group(p.name,p.models.map(id=>[p,id]));
      if(rows.length)point(0,false);else message('No models found. Use + to add a provider.');
    }
    search.oninput=render;
    dialog.onkeydown=e=>{
      e.stopPropagation();if(e.isComposing)return;
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();point(cursor+(e.key==='ArrowDown'?1:-1))}
      if(e.target===search&&e.key==='Enter'){e.preventDefault();rows[cursor]?.click()}
    };
    message('Loading models…');
    try{
      data=await (await fetch(API+'/config')).json();
      const current=composerControl()?.model;
      active=data.models.includes(current)?current:data.model;
      remember(data.provider.id,active);
      if(requestedModel && data.models.includes(requestedModel))return choose(data.providers.find(p=>p.id===data.provider.id),requestedModel);
      render();
    }catch{message('Could not load models. Close this menu and try again.')}
  };
  // The native model button owns reasoning effort. Ctrl+Shift+M opens the provider picker.
  async function providerForm(add) {
    if (document.getElementById('zy-picker')) return;
    const dialog = el('dialog',{id:'zy-picker',style:'width:min(460px,94vw);max-height:90vh;overflow:auto;padding:22px'});
    const box = el('div',{style:'display:grid;gap:12px'});
    const input = (placeholder,type='text')=>el('input',{class:'zy-input',placeholder,type,autocomplete:'off',spellcheck:'false'});
    const select = ()=>el('select',{class:'zy-input zy-select'});
    const button = (text,onclick)=>el('button',{type:'button',class:'zy-btn',text,onclick});
    const provider=select(), model=select(), wire=select(), name=input('Provider name'), url=input('https://example.com/v1','url'), key=input('Optional','password'), manual=input('Exact model ID');
    const chatOption=new Option('Chat Completions (not supported by bundled CLI)','chat');chatOption.disabled=true;
    wire.append(new Option('Responses','responses'),chatOption);
    const status=el('div',{role:'status',style:'font-size:13px;overflow-wrap:anywhere'});
    const row=(...items)=>el('div',{style:'display:flex;gap:8px;align-items:center'},items);
    let current, ids=[], list=[];
    function render(selected) {
      model.replaceChildren(...ids.map(id=>new Option(modelLabel(id),id)));
      if(ids.includes(selected)) model.value=selected;
      model.disabled=!ids.length;
    }
    function change() {
      current=list.find(p=>p.id===provider.value);
      name.value=current?.name || ''; url.value=current?.baseUrl || ''; key.value=manual.value='';
      key.placeholder=current?'Leave blank to keep saved key':'Optional API key';
      wire.value=current?.wireApi || 'responses'; ids=current?.models.slice() || [];
      render(current?.model); status.textContent='';
    }
    function addId() {
      const id=manual.value.trim();
      if(!/^[^\s,]{1,512}$/.test(id)) throw Error('Enter one model ID without spaces or commas.');
      if(!ids.includes(id)) ids.push(id);
      render(id); manual.value=''; status.textContent='Model added. Apply to save.';
    }
    url.oninput=()=>{ids=[];render();key.placeholder='API key for this endpoint';};
    provider.onchange=change;
    async function request(apply) {
      if(apply)return window.zyWithProviderSwitch(()=>performRequest(true)).catch(error=>{status.textContent=error.message});
      return performRequest(false);
    }
    async function performRequest(apply) {
      try {
        if(!/^https?:\/\//i.test(url.value.trim()) || !url.checkValidity()) throw Error('Enter an HTTP or HTTPS base URL.');
        if(wire.value!=='responses')throw Error('This CLI requires an OpenAI Responses-compatible endpoint. Chat Completions-only providers are not supported.');
        if(apply && manual.value.trim()) addId();
        box.inert=true; status.textContent=apply && ids.length?'Saving…':'Detecting models…';
        const body={id:current?.id,baseUrl:url.value.trim(),name:name.value.trim(),apiKey:key.value.trim(),wireApi:wire.value,models:ids,model:model.value};
        const res=await fetch(API+(apply?'/connect':'/discover'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
        if(!res.ok) throw Error((await res.json().catch(()=>null))?.error || 'Check the provider URL and key.');
        const result=await res.json();
        if(!apply){
          url.value=result.baseUrl; ids=result.models; render(model.value);
          status.textContent=ids.length+' models detected. Choose a model and apply.'; return;
        }
        remember(result.provider.id,model.value||result.models[0]);
        await window.zyApplyModels(true);
        dialog.close(); window.__zyToast?.('Provider saved. Local chats now use '+result.provider.name+'.');
      } catch(err){status.textContent=err.message;} finally {box.inert=false;}
    }
    const apply=button('Apply',()=>request(true)); apply.classList.add('zy-primary');
    box.append(el('strong',{text:'Providers & models',style:'font-size:18px'}),field('Provider',provider),field('Display name',name),field('Base URL',url),field('API key',key),field('API format',wire),button('Detect models',()=>request(false)),field('Default model',model),el('small',{text:'No model-list endpoint? Enter the provider’s exact model ID below, then Apply. Xingchi model aliases are not assumed for custom providers.'}),row(manual,button('Add model',()=>{try{addId()}catch(e){status.textContent=e.message}})),status,row(button('Cancel',()=>dialog.close()),apply));
    dialog.append(box); document.body.append(dialog); dialog.onclose=()=>dialog.remove(); dialog.showModal();
    dialog.onkeydown=e=>e.stopPropagation();
    try {
      const res=await fetch(API+'/config'); const data=await res.json(); list=data.providers;
      provider.append(...list.map(p=>new Option(p.name+' · '+p.baseUrl,p.id)),new Option('+ Add provider',''));
      provider.value=add?'':data.provider.id; change(); (add?name:model).focus();
    } catch(e){status.textContent='Could not load providers. Close this menu and try again.';}
  };
  window.addEventListener('keydown',e=>{if(e.ctrlKey && e.shiftKey && e.code==='KeyM'){e.preventDefault();e.stopImmediatePropagation();window.zyPicker();}},true);
})();
