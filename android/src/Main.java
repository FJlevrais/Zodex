package io.github.fjlevrais.zodex;

import android.app.*;
import android.content.*;
import android.graphics.Insets;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import android.net.Uri;
import android.util.Base64;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class Main extends Activity {
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService pool=Executors.newFixedThreadPool(3);
    FrameLayout root;
    volatile WebView web;
    final Semaphore requests=new Semaphore(12);
    SiteBrowser site;
    SiteBrowser previewPage;
    Connection account;
    JSONObject update;
    boolean checking,manualCheck,installing,resumed,loading=true,watchPending,asking;
    Runnable pendingResult;
    String pendingScript;
    boolean ready;
    String fileChat,fileKey;

    void notice(String message){if(!isDestroyed()&&!isFinishing())Toast.makeText(this,message,Toast.LENGTH_LONG).show();}
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        root=new FrameLayout(this);root.setBackgroundColor(0xff161616);setContentView(root);
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v,w)->{
            if(Build.VERSION.SDK_INT>=30){
                Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
            }
            return w;
        });
        root.addView(new ProgressBar(this),new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        pool.execute(()->{
            try{Connection loaded=Connection.load(this);ui.post(()->loaded(loaded,saved));}
            catch(Exception e){ui.post(()->{notice("Please pair again.");loaded(null,null);});}
        });
        check(false);
    }
    void loaded(Connection loaded,Bundle saved){
        if(isDestroyed()||isFinishing())return;
        account=loaded;loading=false;
        if(account!=null){
            if(saved!=null&&getSharedPreferences(Connection.KEY,0).getString("iv","").equals(saved.getString("pairing"))){
                fileChat=saved.getString("fileChat");fileKey=saved.getString("fileKey");
                watchPending=saved.getBoolean("watchPending");
            }
            home();startWatch();
        }else pair(Intent.ACTION_VIEW.equals(getIntent().getAction())?getIntent().getDataString():null);
        if(pendingResult!=null){pendingResult.run();pendingResult=null;}
    }
    @Override protected void onSaveInstanceState(Bundle state){
        super.onSaveInstanceState(state);
        if(account!=null){
            state.putString("pairing",getSharedPreferences(Connection.KEY,0).getString("iv",""));
            state.putString("fileChat",fileChat);state.putString("fileKey",fileKey);
            state.putBoolean("watchPending",watchPending);
        }
    }
    void pair(String link){
        disposeViews();
        ScrollView scroll=new ScrollView(this);root.addView(scroll);
        LinearLayout form=new LinearLayout(this);form.setOrientation(LinearLayout.VERTICAL);scroll.addView(form);
        int pad=Math.round(24*getResources().getDisplayMetrics().density);form.setPadding(pad,pad*2,pad,pad);
        TextView title=new TextView(this);title.setText("Zodex");title.setTextSize(30);form.addView(title);
        TextView help=new TextView(this);help.setTextSize(16);help.setText("\nOn your PC, open Workspace → Sync and start sharing. Choose Pair Android, then scan the QR code with your camera or paste the private link below.\n");form.addView(help);
        EditText invite=new EditText(this);invite.setSingleLine(true);invite.setHint("zodex://pair/…");
        invite.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI|android.text.InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        if(link!=null)invite.setText(link);form.addView(invite);
        Button connect=new Button(this);connect.setText("Pair with desktop");form.addView(connect);
        connect.setOnClickListener(v->{
            String value=invite.getText().toString();connect.setEnabled(false);
            pool.execute(()->{
                try{Connection c=Connection.pair(value);if(Thread.currentThread().isInterrupted())return;c.save(this);ui.post(()->{if(!isDestroyed()&&!isFinishing()){account=c;getIntent().setData(null);home();}});}
                catch(Exception e){ui.post(()->{connect.setEnabled(true);notice(String.valueOf(e.getMessage()));});}
            });
        });
        Button updates=new Button(this);updates.setText("Check for updates");updates.setOnClickListener(v->check(true));form.addView(updates);
    }
    void home(){
        root.removeAllViews();WebView view=web=new WebView(this);root.addView(view);
        view.setBackgroundColor(0xff101321);
        WebSettings s=view.getSettings();s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);s.setJavaScriptEnabled(true);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){return true;}
            @Override public void onPageFinished(WebView v,String url){
                if(web!=v)return;
                ready=true;
                if(pendingScript!=null){v.evaluateJavascript(pendingScript,null);pendingScript=null;}
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(web==v){disposeViews();notice("Chat closed unexpectedly. Reopening…");home();}
                return true;
            }
        });
        Connection c=account;
        view.addJavascriptInterface(new Object(){
            @JavascriptInterface public String palette(){return getSharedPreferences(Connection.KEY,0).getString("palette","null");}
            @JavascriptInterface public void theme(String json){
                if(json.length()>512)return;
                try{
                    JSONObject theme=new JSONObject(json);
                    int base=android.graphics.Color.parseColor(theme.getString("base"));
                    int pane=android.graphics.Color.parseColor(theme.getString("pane"));
                    int top=theme.getString("mode").equals("flat")?base:pane;
                    ui.post(()->{
                        if(web!=view)return;
                        getSharedPreferences(Connection.KEY,0).edit().putString("palette",json).apply();
                        root.setBackground(new android.graphics.drawable.GradientDrawable(android.graphics.drawable.GradientDrawable.Orientation.TOP_BOTTOM,new int[]{top,base}));
                        view.setBackgroundColor(base);
                        Window window=getWindow();window.setStatusBarColor(top);window.setNavigationBarColor(base);
                        int status=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR,nav=View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                        View decor=window.getDecorView();int flags=decor.getSystemUiVisibility()&~(status|nav);
                        if(android.graphics.Color.luminance(top)>.4)flags|=status;
                        if(android.graphics.Color.luminance(base)>.4)flags|=nav;
                        decor.setSystemUiVisibility(flags);
                    });
                }catch(Exception ignored){}
            }
            @JavascriptInterface public void settings(){ui.post(()->{if(web==view)menu();});}
            @JavascriptInterface public void closeApp(){ui.post(()->{if(web==view)moveTaskToBack(true);});}
            @JavascriptInterface public void preview(String id){ui.post(()->showPreview(view,id,0,false));}
            @JavascriptInterface public void projectPreview(String id,int revision,boolean automatic){
                ui.post(()->showPreview(view,id,revision,automatic));
            }
            @JavascriptInterface public void browse(String url){ui.post(()->{if(web==view&&site==null)openWebsite(url);});}
            @JavascriptInterface public void pickFile(String id){ui.post(()->{
                if(web!=view||fileChat!=null)return;fileChat=id;fileKey=null;
                try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),14);}
                catch(ActivityNotFoundException e){fileChat=null;notice("No file picker available.");}
            });}
            @JavascriptInterface public void saveFile(String id,String key,String name){ui.post(()->{
                if(web!=view||fileChat!=null)return;fileChat=id;fileKey=key;
                try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,name),15);}
                catch(ActivityNotFoundException e){fileChat=fileKey=null;notice("No file picker available.");}
            });}
            @JavascriptInterface public void dictate(){ui.post(()->{
                if(web!=view)return;
                try{startActivityForResult(new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM),12);}
                catch(ActivityNotFoundException e){notice("Speech input is unavailable on this phone.");}
            });}
            @JavascriptInterface public void watch(){ui.post(()->{
                if(web!=view)return;
                watchPending=true;startWatch();
            });}
            @JavascriptInterface public void request(int key,String route,String json){
                if(web!=view)return;
                if(!route.matches("list|chat|task|send|stop|review|archive|browser|file")||!requests.tryAcquire()){
                    reply(view,key,"{\"error\":\"Request unavailable. Try again shortly.\"}");return;
                }
                // Leave room for connect/read timeouts inside the chat bridge deadline.
                long queued=SystemClock.elapsedRealtime();
                try{pool.execute(()->{
                    String data;
                    try{
                        if(web!=view)return;
                        if(SystemClock.elapsedRealtime()-queued>7000)throw new IOException("Request expired before sending. Try again.");
                        data=c.post(route,new JSONObject(json)).toString();
                    }
                    catch(Exception e){data="{\"error\":"+JSONObject.quote(e.getMessage()==null?"Check your connection and desktop sharing.":e.getMessage())+"}";}
                    finally{requests.release();}
                    reply(view,key,data);
                });}catch(RejectedExecutionException closed){requests.release();}
            }
        },"Phone");
        view.loadUrl("file:///android_asset/chat.html");
    }
    void reply(WebView view,int key,String data){
        String js="receive("+key+","+JSONObject.quote(data)+")";
        ui.post(()->{if(web==view)view.evaluateJavascript(js,null);});
    }
    void startWatch(){
        if(!watchPending||asking||!resumed||account==null)return;
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            asking=true;requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},13);return;
        }
        watchPending=false;
        if(!TaskWatch.enabled(getSystemService(NotificationManager.class))){notice("Enable approval notifications or keep Zodex open.");return;}
        try{startForegroundService(new Intent(this,TaskWatch.class));}
        catch(RuntimeException e){notice("Keep Zodex open for approval requests.");}
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){
        super.onRequestPermissionsResult(request,permissions,results);
        if(request!=13)return;
        asking=false;
        if(results.length==0||results[0]!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            watchPending=false;notice("Keep Zodex open for approval requests.");
        }else startWatch();
    }
    void menu(){
        new AlertDialog.Builder(this).setTitle(account.name+" · "+account.host).setItems(new String[]{"Check for updates","Refresh","Unpair this device"},(d,i)->{
            if(i==0){if(update!=null)offer();else check(true);}
            if(i==1)web.evaluateJavascript("refresh()",null);
            if(i==2)new AlertDialog.Builder(this).setTitle("Unpair this phone?").setMessage("If offline, also remove this device in Workspace → Sync.")
            .setNegativeButton("Cancel",null).setPositiveButton("Unpair",(dialog,which)->{
                stopService(new Intent(this,TaskWatch.class));Connection previous=account;account=null;getSharedPreferences(Connection.KEY,0).edit().clear().apply();pair(null);
                previous.close();watchPending=false;fileChat=fileKey=null;
                pool.execute(()->{try{new Connection(previous).post("logout",new JSONObject());}catch(Exception ignored){}});
            }).show();
        }).show();
    }
    void check(boolean manual){
        if(checking){manualCheck|=manual;return;}
        SharedPreferences prefs=getSharedPreferences("updates",0);
        long age=System.currentTimeMillis()-prefs.getLong("checked",0);
        if(!manual && age>=0 && age<21600000)return;
        manualCheck=manual;checking=true;pool.execute(()->{
            try{
                JSONObject result=Updates.check(this);prefs.edit().putLong("checked",System.currentTimeMillis()).apply();
                ui.post(()->{checking=false;update=result;if(isFinishing() || isDestroyed())return;if(result!=null)offer();else if(manualCheck)notice("Zodex is up to date.");});
            }catch(Exception e){ui.post(()->{checking=false;if(manualCheck)notice("Update check failed: "+e.getMessage());});}
        });
    }
    void offer(){
        if(installing){notice("Preparing update…");return;}
        JSONObject asset=update;
        new AlertDialog.Builder(this).setTitle("Update Zodex?").setMessage("Android build "+update.optInt("code")+" is available. Zodex will verify the download before Android asks to install it.")
        .setNegativeButton("Later",null).setPositiveButton("Update",(d,i)->{
            if(installing)return;
            installing=true;notice("Preparing update…");pool.execute(()->{
                try{Updates.install(this,asset);}catch(Exception e){ui.post(()->notice(e.getMessage()));}
                finally{ui.post(()->installing=false);}
            });
        }).show();
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(loading){pendingResult=()->handleResult(request,result,data);return;}
        handleResult(request,result,data);
    }
    void deliver(String script){
        if(ready)web.evaluateJavascript(script,null);else pendingScript=script;
    }
    void handleResult(int request,int result,Intent data){
        if(request==14||request==15){
            String id=fileChat,key=fileKey;fileChat=fileKey=null;
            if(result!=RESULT_OK||data==null||web==null||id==null||(request==15)!=(key!=null))return;
            Uri uri=data.getData();if(uri==null||!"content".equals(uri.getScheme()))return;
            Connection c=account;WebView view=web;
            pool.execute(()->{
                try{
                    JSONObject payload=new JSONObject().put("id",id);
                    if(request==14){
                        String column=android.provider.OpenableColumns.DISPLAY_NAME,name="file";
                        try(android.database.Cursor cursor=getContentResolver().query(uri,new String[]{column},null,null,null)){
                            if(cursor!=null&&cursor.moveToFirst())name=cursor.getString(0);
                        }
                        try(InputStream in=getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
                            byte[] buf=new byte[16384];int n;
                            while((n=in.read(buf))!=-1){if(out.size()+n>2097152)throw new IOException("Choose a file up to 2 MB.");out.write(buf,0,n);}
                            payload.put("name",name).put("data",Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP));
                        }
                        String target=c.post("attach",payload).getString("id");
                        ui.post(()->{if(web==view)deliver("uploaded("+JSONObject.quote(id)+","+JSONObject.quote(target)+")");});
                    }else{
                        byte[] bytes=Base64.decode(c.post("file",payload.put("key",key)).getString("data"),Base64.DEFAULT);
                        try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){out.write(bytes);}
                        ui.post(()->{if(web==view)notice("File saved.");});
                    }
                }catch(Exception e){ui.post(()->{if(web==view)notice("File transfer failed: "+e.getMessage());});}
            });
        }
        if(request==12 && result==RESULT_OK && data!=null && web!=null){
            java.util.ArrayList<String> words=data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
            if(words!=null && !words.isEmpty())deliver("dictated("+JSONObject.quote(words.get(0))+")");
        }
    }
    void showPreview(WebView view,String id,int revision,boolean automatic){
        if(web!=view||!id.matches("[a-f0-9-]{36}")||revision<0)return;
        SharedPreferences prefs=getSharedPreferences(Connection.KEY,0);
        String key="previewed:"+id;
        boolean handled=automatic&&revision>0&&prefs.getInt(key,-1)>=revision;
        if(!handled&&resumed&&site==null){
            try{
                getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(view.getWindowToken(),0);
                site=new SiteBrowser(this,account,id,null);root.addView(site);
                view.setVisibility(View.GONE);view.onPause();
                if(revision>0)prefs.edit().putInt(key,revision).apply();
                handled=true;
            }catch(RuntimeException failure){
                closeSite();notice("Could not open the browser. Tap Preview site to retry.");
            }
        }
        if(web==view)view.evaluateJavascript("previewResult("+JSONObject.quote(id)+","+revision+","+handled+")",null);
    }
    void openWebsite(String url){
        if(!resumed||web==null||previewPage!=null)return;
        String address=SiteBrowser.address(url);
        if(address==null){notice("Use a valid HTTPS website address.");return;}
        previewPage=site;
        if(site!=null){site.setVisibility(View.GONE);site.page.onPause();}
        else{web.setVisibility(View.GONE);web.onPause();}
        site=new SiteBrowser(this,null,null,address);root.addView(site);
    }
    void backToPreview(){
        if(previewPage==null){closeSite();return;}
        root.removeView(site);site.dispose();site=previewPage;previewPage=null;
        site.setVisibility(View.VISIBLE);if(resumed)site.page.onResume();
    }
    void closeSite(){
        if(site==null)return;
        if(previewPage!=null){root.removeView(previewPage);previewPage.dispose();previewPage=null;}
        root.removeView(site);site.dispose();site=null;
        if(web!=null){web.setVisibility(View.VISIBLE);if(resumed)resumeChat();}
    }
    void resumeChat(){web.onResume();if(ready)web.evaluateJavascript("maybeOpenPage();refresh()",null);}
    void disposeViews(){
        WebView old=web;web=null;ready=false;pendingScript=null;
        closeSite();root.removeAllViews();
        if(old!=null)old.destroy();
    }
    @Override protected void onResume(){
        super.onResume();resumed=true;startWatch();
        if(site!=null)site.page.onResume();else if(web!=null)resumeChat();
    }
    @Override protected void onPause(){
        resumed=false;if(site!=null)site.page.onPause();else if(web!=null)web.onPause();super.onPause();
    }
    @Override protected void onDestroy(){
        disposeViews();pool.shutdownNow();if(account!=null)account.close();
        ui.removeCallbacksAndMessages(null);super.onDestroy();
    }
    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        if(TaskWatch.OPEN.equals(intent.getAction())){
            if(site!=null)closeSite();else if(resumed&&ready)web.evaluateJavascript("refresh()",null);
        }
    }
    @Override public void onBackPressed(){if(site!=null)site.back();else if(ready)web.evaluateJavascript("back()",null);else super.onBackPressed();}
}
