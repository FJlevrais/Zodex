import {n as react,t as jsx} from './jsx-runtime-DXKlqYIQ.js';
import {r as Menu} from './dropdown-Cq1gji_m.js';
import {t as Check} from './check-md-DsxzT6_-.js';
const React=react(),view=jsx();

export function ProviderMenu({Submenu,onClose,disabled}) {
  const [config,setConfig]=React.useState(null);
  React.useEffect(()=>{
    let alive=true;
    const changed=()=>fetch('http://127.0.0.1:47831/config',{signal:AbortSignal.timeout(5000)})
      .then(response=>{if(!response.ok)throw Error();return response.json()}).then(data=>{if(alive)setConfig(data)}).catch(()=>{});
    changed();window.addEventListener('zylo-catalog',changed);
    return ()=>{alive=false;window.removeEventListener('zylo-catalog',changed)};
  },[]);
  const open=action=>{onClose?.();setTimeout(action,0)};
  const item=(label,action,key,extra={})=>view.jsx(Menu.Item,{...extra,onSelect:()=>open(action),children:label},key);
  const children=[view.jsx(Menu.Title,{children:'Provider'},'title')];
  for(const provider of config?.providers||[]) children.push(item(provider.name,()=>window.zySelectProvider?.(provider.id).catch(error=>window.__zyToast?.(error.message,true)),provider.id,
    {RightIcon:config.provider?.id===provider.id?Check:undefined,SubText:provider.baseUrl}));
  if(!config)children.push(item('Choose provider & model…',()=>window.zyPicker?.(),'choose'));
  children.push(view.jsx(Menu.Separator,{},'separator'),item('Add custom provider…',()=>window.zyPicker?.(true),'add'),
    item('Manage providers & models…',()=>window.zyManageProviders?.(),'manage'));
  return view.jsx(Submenu,{label:config?.provider?.name?'Provider · '+config.provider.name:'Provider',disabled,
    contentClassName:'min-w-[260px] max-w-[360px]',children});
}
