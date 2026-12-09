"use strict";
// Only verified normal browser windows may use the native panel.
async function routePanel(api,tab,surface,verifiedType){
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab?.windowId))return {ok:false,t:"No YouTube window found."};
  // Never await window discovery before opening: native API needs the click gesture.
  if(surface==="browser"&&verifiedType==="normal"&&api.sidePanel?.open){
    try{await api.sidePanel.open({windowId:tab.windowId});return {ok:true,t:"native"};}catch{}
  }
  try{
    const url=api.runtime.getURL("manager.html")+"?targetTab="+tab.id;
    await api.windows.create({url,type:"popup",width:420,height:740,focused:true});
    return {ok:true,t:"popup"};
  }catch(e){return {ok:false,t:"Could not open LocalYoutube: "+e.message};}
}
