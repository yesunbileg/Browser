from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/tests/brave_smoke.py')
s=p.read_text()
old="""        reason:r.getElementById('toggle')?.title||''};"""
new="""        reason:r.getElementById('toggle')?.title||'',
        bootstrapClicks:window.__lc5BootstrapClicks||0,
        bootstrapText:window.__lc5BootstrapText||''};"""
assert old in s;s=s.replace(old,new,1)
needle="""        for i in (0,1):
            evaluation(opened[i],"document.getElementById('yesko-auto-continue').shadowRoot.getElementById('toggle').click()")"""
replacement="""        # No logged-in ChatGPT composer exists here. Provide a synthetic
        # visible thread composer solely to exercise the actual DOM bootstrap.
        fixture = r'''(() => {
          const f=document.createElement('form');
          f.setAttribute('data-chatgpt-composer','');
          f.setAttribute('data-composer-placement','thread');
          f.style.cssText='position:fixed;top:10px;left:10px;z-index:999;width:250px;background:white;color:black';
          const e=document.createElement('div');
          e.setAttribute('role','textbox');
          e.setAttribute('aria-label','Ask ChatGPT');
          e.setAttribute('contenteditable','true');
          e.style.cssText='display:block;width:190px;min-height:32px';
          e.innerHTML='<p data-empty-paragraph="true"><br></p>';
          const attachment=document.createElement('div');
          attachment.setAttribute('data-composer-attachments','');
          const idle=document.createElement('button');
          idle.type='button';idle.setAttribute('aria-label','Start Voice');
          idle.textContent='Voice';
          const btn=document.createElement('button');
          btn.type='submit';btn.setAttribute('aria-label','Send');
          btn.textContent='Send';
          window.__lc5BootstrapClicks=0;
          btn.addEventListener('click',event=>{
            event.preventDefault();
            window.__lc5BootstrapClicks++;
            window.__lc5BootstrapText=e.innerText.trim();
          });
          f.addEventListener('submit',event=>event.preventDefault());
          f.append(e,attachment,idle,btn);
          document.body.append(f);
          return {ready:true,forms:document.querySelectorAll(
            'form[data-chatgpt-composer][data-composer-placement="thread"]').length};
        })()'''
        for i in (0,1):
            fixture_state=evaluation(opened[i],fixture)
            print('SYNTHETIC_COMPOSER_'+str(i+1),json.dumps(fixture_state))
            assert fixture_state['forms']==1
        for i in (0,1):
            evaluation(opened[i],"document.getElementById('yesko-auto-continue').shadowRoot.getElementById('toggle').click()")"""
assert needle in s;s=s.replace(needle,replacement,1)
old="""            assert s['on']=='ON',s
            assert s['capturing'] is True,s"""
new="""            assert s['on']=='ON',s
            assert s['bootstrapClicks']==1,s
            assert s['bootstrapText']=='continue',s
            assert s['capturing'] is True,s"""
assert old in s;s=s.replace(old,new,1)
old="'PASS: 5s capture UI, independent tabs, same-chat guard, hidden timer and per-tab Stop'"
new="'PASS: synthetic DOM UI bootstrap once per chat, red capture timer, isolated tabs and Stop'"
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('Smoke now tests one synthetic composer submission per Start, no real auth/network POST')
