'use strict';
// Best-effort heartbeat. Browser suspension may delay ticks; never claim hard realtime.
setInterval(()=>postMessage({op:'tick'}),1000);
