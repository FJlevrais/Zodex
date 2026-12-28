// Serialize presentation, never renderer code, React state or Electron handles.
const ids=new WeakMap();
const sheetText=new WeakMap();
let serial=0, targets=new Map();
const blocked=new Set('script style link base meta template noscript iframe webview object embed audio video source track foreignobject animate set animatetransform'.split(' '));
const attributes=/^(?:id|class|style|dir|lang|role|title|aria-[\w-]+|data-[\w-]+|disabled|readonly|open|checked|selected|placeholder|type|rows|cols|colspan|rowspan|width|height|viewBox|preserveAspectRatio|d|fill|stroke|stroke-[\w-]+|fill-rule|clip-rule|opacity|transform|points|x|y|x1|y1|x2|y2|r|rx|ry|cx|cy|offset|stop-color|pathLength)$/;
function attrs(el){
  const out={};
  for(const {name,value} of el.attributes){
    if(!attributes.test(name) || /secret|password|api-key|access-token|data-value/i.test(name) || value.length>20000)continue;
    if(name.startsWith('data-') && value.length>100)continue;
    out[name]=value;
  }
  return out;
}
function layout(){
  const next=new Map();
  function walk(el){
    if(el.nodeType===3)return el.data;
    if(el.nodeType!==1 || blocked.has(el.localName.toLowerCase()) || el.hidden===true || el.matches('dialog:not([open]),input[type=hidden]'))return null;
    if(el.namespaceURI==='http://www.w3.org/1999/xhtml' && getComputedStyle(el).display==='none')return null;
    if(!ids.has(el))ids.set(el,++serial);
    const index=ids.get(el), a=attrs(el), children=[];
    next.set(index,el);
    const secret=el.matches('input[type=password],[autocomplete*=password],[autocomplete=one-time-code]') || /api.?key|secret|password|token/i.test([el.id,el.getAttribute('name'),el.getAttribute('placeholder')].join(' '));
    if(!secret && (el.matches('input,textarea,select') || el.contentEditable==='true')){
      a.edit=el.contentEditable==='true'?'rich':'plain';
      a.current=el.contentEditable==='true'?el.innerText:el.value;
    }
    if(el instanceof HTMLInputElement)a.tick=el.checked;
    if(el.scrollTop || el.scrollLeft)a.scroll=[el.scrollLeft,el.scrollTop];
    if(el.matches('dialog:modal'))a.modal=true;
    if(el.localName==='img' && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(el.src) && el.src.length<150000)a.picture=el.src;
    if(!el.matches('textarea,input,canvas') && !(secret && el.contentEditable==='true'))for(const child of el.childNodes){
      const item=walk(child);if(item!==null)children.push(item);
    }
    return [index,el.localName,a,children];
  }
  const css=[];
  for(const sheet of document.styleSheets){
    if(sheet.disabled)continue;
    try{
      if(sheet.ownerNode?.localName==='style')css.push(sheet.ownerNode.textContent);
      else {
        if(!sheetText.has(sheet))sheetText.set(sheet,Array.from(sheet.cssRules,r=>r.cssText).join('\n'));
        css.push(sheetText.get(sheet));
      }
    }catch{}
  }
  const body=walk(document.body);
  targets=next;
  return {root:attrs(document.documentElement),body,css:css.join('\n')};
}
export function phoneLayout(index,editing=false,option=null){
  if(index===undefined)return layout();
  const el=targets.get(index);
  if(!el?.isConnected || el.closest('[inert],:disabled') || !el.checkVisibility({visibilityProperty:true}))return null;
  if(editing && (!el.matches('input:not([type]),input[type=text],input[type=search],input[type=url],input[type=email],textarea,[contenteditable=true]') || el.readOnly))return null;
  el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
  const rect=el.getBoundingClientRect();
  const x=(Math.max(rect.left,0)+Math.min(rect.right,innerWidth))/2,y=(Math.max(rect.top,0)+Math.min(rect.bottom,innerHeight))/2;
  const hit=document.elementFromPoint(x,y);
  if(!hit || (!el.contains(hit) && !hit.contains(el)))return null;
  if(option!==null){
    if(el.localName!=='select' || !el.options[option] || el.options[option].disabled)return null;
    el.selectedIndex=option;
    el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  }
  if(editing){
    el.focus();
    if(document.activeElement!==el)return null;
    if(el.contentEditable==='true'){
      const selection=getSelection();selection.selectAllChildren(el);
    }else el.select();
  }
  return {x,y,viewport:innerWidth};
}
