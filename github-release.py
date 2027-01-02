"""GitHub release operations using the existing Git credential manager."""
import hashlib, http.client, json, subprocess, sys, urllib.request, urllib.error, urllib.parse
from pathlib import Path

def credentials():
    result=subprocess.run(['git','credential','fill'],input='protocol=https\nhost=github.com\n\n',text=True,capture_output=True,check=True)
    values=dict(line.split('=',1) for line in result.stdout.splitlines() if '=' in line)
    return values['password']

def api(route, data=None, method=None):
    request=urllib.request.Request('https://api.github.com'+route,
      data=json.dumps(data).encode() if data is not None else None,
      headers={'Authorization':'Bearer '+credentials(),'Accept':'application/vnd.github+json','User-Agent':'Zodex-release','X-GitHub-Api-Version':'2022-11-28'},method=method)
    with urllib.request.urlopen(request,timeout=120) as response:return json.load(response)

if __name__=='__main__':
    if sys.argv[1]=='identity':
        user=api('/user');print(json.dumps({key:user.get(key) for key in ['login','id','name']}))
    elif sys.argv[1]=='draft':
        body=Path('RELEASE_NOTES.md').read_text(encoding='utf8')
        result=api('/repos/FJlevrais/Zodex/releases',{'tag_name':'v2.3.4','target_commitish':sys.argv[2],'name':'Zodex 2.3.4 — Composer, context and file-view fixes','body':body,'draft':True,'prerelease':False})
        Path('release-id.txt').write_text(str(result['id']));print(json.dumps({'id':result['id'],'url':result['html_url'],'draft':result['draft']}))
    elif sys.argv[1]=='publish':
        rid=Path('release-id.txt').read_text().strip()
        result=api('/repos/FJlevrais/Zodex/releases/'+rid,{'draft':False,'make_latest':'true'},'PATCH')
        print(json.dumps({'id':result['id'],'url':result['html_url'],'draft':result['draft']}))
    elif sys.argv[1]=='upload':
        rid=Path('release-id.txt').read_text().strip()
        for name in sys.argv[2:]:
            file=Path(name)
            connection=http.client.HTTPSConnection('uploads.github.com',timeout=600)
            route='/repos/FJlevrais/Zodex/releases/'+rid+'/assets?name='+urllib.parse.quote(file.name)
            connection.putrequest('POST',route)
            for key,value in {'Authorization':'Bearer '+credentials(),'User-Agent':'Zodex-release','Content-Type':'application/octet-stream','Content-Length':str(file.stat().st_size)}.items():connection.putheader(key,value)
            connection.endheaders()
            with file.open('rb') as stream:
                for chunk in iter(lambda:stream.read(1024*1024),b''):connection.send(chunk)
            response=connection.getresponse();result=json.loads(response.read())
            if response.status!=201:raise RuntimeError('GitHub asset upload failed: '+str(response.status)+' '+str(result.get('message')))
            expected='sha256:'+hashlib.file_digest(file.open('rb'),'sha256').hexdigest()
            if result.get('digest')!=expected:raise RuntimeError('GitHub asset digest mismatch for '+file.name)
            print(json.dumps({'name':file.name,'size':result['size'],'digest':result['digest']}),flush=True)
            connection.close()
    elif sys.argv[1]=='verify':
        rid=Path('release-id.txt').read_text().strip()
        result=api('/repos/FJlevrais/Zodex/releases/'+rid)
        print(json.dumps({'url':result['html_url'],'draft':result['draft'],'tag':result['tag_name'],'target':result['target_commitish'],'assets':[{key:asset.get(key) for key in ['name','size','digest','state']} for asset in result['assets']]}))
