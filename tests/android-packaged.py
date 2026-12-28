"""Smoke test the signed APK chat asset with a simulated Android bridge."""
from pathlib import Path
import sys
import zipfile
from playwright.sync_api import sync_playwright

with zipfile.ZipFile(Path(sys.argv[1])) as apk:
    html = apk.read('assets/chat.html').decode('utf8')
assert '<!--icons-->' not in html
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width': 360, 'height': 780})
    page.set_default_timeout(4000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.evaluate('''() => {
      window.attempts=[];
      const c={id:'test',title:'Portfolio',project:'Site',location:'PC',updated:1,revision:5000};
      const messages=Array.from({length:c.revision},(_,i)=>({role:i%2?'assistant':'user',content:'Item '+i}));
      messages[4998].tools=[{type:'commandExecution',input:'test',output:'<img src=x>',status:'completed',exit:0}];
      window.Phone={projectPreview(id,rev,auto){window.openedSite=id;previewResult(id,rev,true)},request(key,route,json){
        const body=JSON.parse(json);
        const send=value=>receive(key,JSON.stringify(value));
        if(route==='list')return send(body.version==='v1'?{unchanged:true}:{name:'PC',version:'v1',grant:'g',project:'Site',chats:[c]});
        if(route==='task'){
          attempts.push(body.requestId);
          if(attempts.length===1)return send({error:'Lost response'});
        }
        send({...c,messages});
      }};
    }''')
    page.set_content(html)
    page.fill('textarea', 'Build a site')
    page.click('#go')
    assert page.input_value('textarea') == 'Build a site'
    page.click('#go')
    assert page.evaluate('attempts.length===2 && attempts[0]===attempts[1] && /^[a-f0-9]{32}$/.test(attempts[0])')
    assert page.locator('#thread article').count() == 50
    page.get_by_text('Show earlier messages').click()
    assert page.locator('#thread article').count() == 100
    page.click('.tool-group > summary')
    page.click('.tool-row > summary')
    assert page.inner_text('pre.output') == '<img src=x>'
    page.fill('textarea', 'Follow up')
    page.click('#site')
    assert page.evaluate('window.openedSite') == 'test'
    assert page.input_value('textarea') == 'Follow up'
    page.evaluate('''() => {
      window.urls=[];Phone.browse=url=>urls.push(url);
      Phone.request=(key,route,json)=>{
        const body=JSON.parse(json),c={id:'test',title:'Portfolio',project:'Site',location:'PC',updated:3,revision:2};
        if(route==='task'&&!body.browse)throw Error('Missing mobile browser flag');
        const messages=[{role:'user',content:'Open the docs'},{role:'assistant',content:'Visit https://example.org/help.',openPage:'https://example.org/docs'}];
        receive(key,JSON.stringify(route==='list'?{name:'PC',chats:[c]}:{...c,messages}));
      };
    }''')
    page.fill('textarea', 'Open the docs')
    page.click('#go')
    page.evaluate('refresh()')
    assert page.evaluate('urls') == ['https://example.org/docs']
    page.get_by_text('https://example.org/help', exact=True).click()
    page.click('#toggle')
    page.click('#webpage')
    page.get_by_label('Website address').fill('example.com')
    page.get_by_label('Website address').press('Enter')
    assert page.evaluate('urls.slice(1)') == ['https://example.org/help', 'https://example.com/']
    page.evaluate('''() => {
      window.launches=[];
      Phone.projectPreview=(id,n,automatic)=>{launches.push([id,n,automatic]);previewResult(id,n,launches.length>1)};
      chat.messages.push({role:'user',content:'Show my website'},{role:'assistant',content:'Ready',openPage:'preview'});
      awaitingPage=null;input.value='Draft';menu('Approval',[]);maybeOpenPage();
    }''')
    assert page.evaluate('launches.length') == 0
    page.evaluate('closeMenu()')
    assert page.evaluate('launches.length') == 1
    page.evaluate('maybeOpenPage();maybeOpenPage()')
    assert page.evaluate('launches') == [['test',4,True],['test',4,True]]
    assert page.input_value('textarea') == 'Draft'
    page.fill('textarea','Open the website preview on my phone')
    page.click('#go')
    assert page.evaluate('launches.at(-1)') == ['test',4,False]
    assert not errors, errors
    browser.close()
    print('Packaged chat passed: retry, unchanged list, 5,000 messages, tools, preview, draft')
