package io.github.fjlevrais.zodex;

import android.app.Activity;
import android.graphics.Insets;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.concurrent.*;
import java.util.zip.GZIPInputStream;
import org.json.JSONObject;

/** Locally laid-out desktop elements. The WebView has no access to network or credentials. */
public final class Desktop extends Activity {
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    WebView web;
    Connection connection;
    boolean ready,visible,loading;
    volatile int generation;
    String session="",css="",digest="";
    final Runnable refresh=this::load;

    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        String html;
        try{
            connection=Connection.load(this);
            html=Connection.read(getAssets().open("desktop.html"),200000);
        }catch(Exception e){finish();return;}
        if(connection==null){finish();return;}
        web=new WebView(this);web.setBackgroundColor(Main.BASE);
        WebSettings prefs=web.getSettings();prefs.setAllowFileAccess(false);prefs.setAllowContentAccess(false);
        prefs.setBlockNetworkLoads(true);prefs.setJavaScriptEnabled(true);prefs.setTextZoom(100);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public void onPageFinished(WebView v,String url){ready=true;load();}
        });
        web.addJavascriptInterface(new Controls(),"Phone");
        android.widget.FrameLayout root=new android.widget.FrameLayout(this);root.addView(web,-1,-1);
        root.setOnApplyWindowInsetsListener((v,w)->{
            int l=w.getSystemWindowInsetLeft(),t=w.getSystemWindowInsetTop(),r=w.getSystemWindowInsetRight(),b=w.getSystemWindowInsetBottom();
            if(Build.VERSION.SDK_INT>=30){Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());l=i.left;t=i.top;r=i.right;b=i.bottom;}
            v.setPadding(l,t,r,b);return w;
        });
        setContentView(root);
        web.loadDataWithBaseURL("https://zodex.invalid/",html,"text/html","UTF-8",null);
    }
    void js(String code){if(web!=null)web.evaluateJavascript(code,null);}
    void later(long ms){ui.removeCallbacks(refresh);if(visible)ui.postDelayed(refresh,ms);}
    void load(){
        if(!visible || !ready || loading)return;
        int epoch=generation;String id=session,style=css,previous=digest;loading=true;
        worker.execute(()->{
            try{
                JSONObject data=connection.post("live",new JSONObject().put("type","layout").put("session",id).put("css",style).put("digest",previous));
                String payload=data.has("layout")?Connection.read(new GZIPInputStream(new ByteArrayInputStream(Base64.decode(data.getString("layout"),Base64.NO_WRAP))),16000000):null;
                ui.post(()->{
                    if(epoch!=generation)return;
                    loading=false;session=data.optString("session");css=data.optString("css");digest=data.optString("digest");
                    if(payload!=null)js("window.drawZodex(JSON.parse("+JSONObject.quote(payload)+"))");
                    later(650);
                });
            }catch(Exception e){ui.post(()->{
                if(epoch!=generation)return;
                reset();js("window.zodexMessage("+JSONObject.quote(String.valueOf(e.getMessage()))+")");later(3000);
            });}
        });
    }
    final class Controls {
        @JavascriptInterface public void back(){ui.post(Desktop.this::finish);}
        @JavascriptInterface public void send(String json){
            if(json==null || json.length()>70000)return;
            ui.post(()->{
                if(!visible || session.isEmpty())return;
                int epoch=generation;String id=session;
                worker.execute(()->{
                    if(epoch!=generation)return;
                    try{
                        JSONObject event=new JSONObject(json);
                        if(!event.optString("type").matches("activate|context|edit|wheel|choose"))return;
                        connection.post("live",event.put("session",id));
                        ui.post(()->{if(epoch==generation)later(130);});
                    }catch(Exception e){ui.post(()->{if(epoch==generation)Toast.makeText(Desktop.this,e.getMessage(),Toast.LENGTH_LONG).show();});}
                });
            });
        }
    }
    void reset(){generation++;loading=false;session=css=digest="";ui.removeCallbacks(refresh);}
    @Override protected void onResume(){super.onResume();visible=true;load();}
    @Override protected void onPause(){visible=false;reset();js("window.zodexMessage?.('Connecting…')");super.onPause();}
    @Override protected void onDestroy(){worker.shutdownNow();if(web!=null){web.removeJavascriptInterface("Phone");web.destroy();web=null;}super.onDestroy();}
}
