'use strict';
// Offscreen document owns a dedicated Web Worker; only runtime messages bridge to the service worker.
const ticker=new Worker(chrome.runtime.getURL('ticker.js'));
ticker.onmessage=event=>{
 if(event.data?.op==='tick')chrome.runtime.sendMessage({channel:'lc5s-heartbeat'}).catch(()=>{});
};
