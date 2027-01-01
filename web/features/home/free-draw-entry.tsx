import {useRef,useState,type ReactNode} from "react";
import {type Locale,uiText} from "../../shared/i18n/locale";
import {WorkspaceIcon as Icon} from "../../shared/ui/workspace-icon";

const labels:Record<Locale,[string,string]> = {
  "zh-CN":["自由创作","无需配置"],en:["Free draw","no setup"],
  ja:["自由制作","設定不要"],ko:["자유 창작","설정 불필요"],es:["Dibujo libre","sin configurar"],
  "pt-BR":["Desenho livre","sem ajustes"],ru:["Рисовать","без настройки"],
};
type Editor=typeof import("../project-workspace/agent/canvas/pixel-editor").FreeEditor;

export function FreeDrawEntry({locale,disabled,sample}:{locale:Locale;disabled:boolean;sample?:ReactNode}){
  const [title,hint]=labels[locale];
  const [Editor,show]=useState<Editor>();
  const [loading,setLoading]=useState(false);
  const [failed,setFailed]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  async function open(){
    setLoading(true);setFailed(false);
    try{
      const mod=await import("../project-workspace/agent/canvas/pixel-editor");
      show(()=>mod.FreeEditor);
    }catch{setFailed(true)}
    finally{setLoading(false)}
  }
  function close(){
    show(undefined);
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  return <>
    <div className="pf-sample-start">
      <button type="button" className="pf-free-entry" aria-haspopup="dialog" ref={trigger}
        disabled={disabled||loading} aria-busy={loading} onClick={open}>
        <Icon name={loading?"loader":"edit"}/>{title}
      </button>
      {sample}
      <span>{hint}</span>
    </div>
    {failed&&<p role="alert">{uiText(locale,"画布加载失败，请重试。","Could not load the canvas. Try again.")}</p>}
    {Editor&&<Editor title={title} close={close}/>}
  </>;
}
