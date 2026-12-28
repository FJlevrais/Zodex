package io.github.fjlevrais.zodex;

import android.net.Uri;
import android.util.Base64;
import android.view.Gravity;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.concurrent.Semaphore;
import org.json.JSONObject;

// A separate origin and WebView per preview. Project JavaScript never gets the Phone bridge.
final class SiteBrowser extends LinearLayout {
    // Queue WebView subresources fairly across previews. Leave two PC transfer slots free.
    private static final Semaphore transfers=new Semaphore(2,true);
    final WebView page;
    final Connection pc;
    final Main main;
    volatile boolean closed;
    SiteBrowser(Main main,Connection source,String chat){
        super(main);this.main=main;setOrientation(VERTICAL);setBackgroundColor(0xff18191b);
        pc=new Connection(source);
        LinearLayout bar=new LinearLayout(main);bar.setGravity(Gravity.CENTER_VERTICAL);addView(bar);
        page=new WebView(main);
        Button back=control(bar,"‹","Back",this::back);
        Button forward=control(bar,"›","Forward",()->page.goForward());
        TextView label=new TextView(main);label.setSingleLine();label.setEllipsize(android.text.TextUtils.TruncateAt.END);
        label.setTextColor(0xffeeeeee);label.setText("PC preview");bar.addView(label,new LayoutParams(0,-2,1));
        control(bar,"↻","Refresh",()->page.reload());control(bar,"×","Close preview",main::closeSite);
        ProgressBar progress=new ProgressBar(main,null,android.R.attr.progressBarStyleHorizontal);addView(progress,new LayoutParams(-1,6));
        addView(page,new LayoutParams(-1,0,1));
        WebSettings s=page.getSettings();s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        // HTTPS must reach shouldInterceptRequest. It supplies every response,
        // including denials, without letting WebView fetch a remote page.
        s.setJavaScriptEnabled(true);s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBuiltInZoomControls(true);s.setDisplayZoomControls(false);s.setUseWideViewPort(true);s.setLoadWithOverviewMode(true);
        String host="site-"+java.util.UUID.randomUUID()+".invalid";
        forward.setEnabled(false);
        page.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView v,int value){progress.setProgress(value);progress.setVisibility(value==100?INVISIBLE:VISIBLE);}
        });
        page.setWebViewClient(new WebViewClient(){
            boolean local(Uri uri){return "https".equals(uri.getScheme())&&host.equals(uri.getAuthority());}
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !local(r.getUrl());}
            @Override public void onPageFinished(WebView v,String url){
                if(closed)return;
                label.setText(v.getTitle()==null?Uri.parse(url).getPath():v.getTitle());
                forward.setEnabled(v.canGoForward());back.setContentDescription(v.canGoBack()?"Back":"Back to chat");
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(main.site==SiteBrowser.this){main.closeSite();main.notice("Preview closed unexpectedly.");}
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                Uri uri=r.getUrl();
                if(closed||!local(uri)||!"GET".equals(r.getMethod()))return unavailable();
                try{transfers.acquire();}
                catch(InterruptedException interrupted){Thread.currentThread().interrupt();return unavailable();}
                try{
                    if(closed)return unavailable();
                    JSONObject asset=pc.post("preview",new JSONObject().put("id",chat).put("path",uri.getPath()));
                    if(closed)return unavailable();
                    String mime=asset.getString("mime");
                    HashMap<String,String> headers=new HashMap<>();headers.put("Cache-Control","no-store");
                    headers.put("X-Content-Type-Options","nosniff");
                    headers.put("Content-Security-Policy","default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'none'; base-uri 'self'; form-action 'none'");
                    return new WebResourceResponse(mime,mime.startsWith("text/")?"UTF-8":null,200,"OK",headers,
                        new ByteArrayInputStream(Base64.decode(asset.getString("data"),Base64.DEFAULT)));
                }catch(Exception e){
                    if(r.isForMainFrame())main.ui.post(()->{if(!closed)main.notice(e.getMessage());});
                    return unavailable();
                }finally{transfers.release();}
            }
        });
        page.loadUrl("https://"+host+"/");
    }
    Button control(LinearLayout bar,String text,String description,Runnable action){
        Button b=new Button(main);b.setText(text);b.setTextSize(22);b.setContentDescription(description);
        b.setOnClickListener(v->action.run());int size=Math.round(48*getResources().getDisplayMetrics().density);
        bar.addView(b,new LayoutParams(size,size));return b;
    }
    static WebResourceResponse unavailable(){
        return new WebResourceResponse("text/plain","UTF-8",404,"Unavailable",null,new ByteArrayInputStream(
            "Preview unavailable. Check PC sharing and build an index.html, then refresh.".getBytes(StandardCharsets.UTF_8)));
    }
    void back(){if(page.canGoBack())page.goBack();else main.closeSite();}
    void dispose(){if(closed)return;closed=true;pc.close();removeView(page);page.destroy();}
}
