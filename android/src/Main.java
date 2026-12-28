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
    WebView web;
    SiteBrowser site;
    Connection account;
    JSONObject update;
    boolean checking;
    String fileChat,fileKey;

    void notice(String message){Toast.makeText(this,message,Toast.LENGTH_LONG).show();}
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
        try{account=Connection.load(this);}catch(Exception e){notice("Please pair again.");}
        if(account!=null)home();else pair(Intent.ACTION_VIEW.equals(getIntent().getAction())?getIntent().getDataString():null);
        check(false);
    }
    void pair(String link){
        closeSite();
        root.removeAllViews();
        if(web!=null){web.destroy();web=null;}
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
                try{Connection c=Connection.pair(value);c.save(this);ui.post(()->{if(!isDestroyed()){account=c;getIntent().setData(null);home();}});}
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
            @JavascriptInterface public void preview(String id){ui.post(()->{
                if(web!=view||site!=null||!id.matches("[a-f0-9-]{36}"))return;
                getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(view.getWindowToken(),0);
                site=new SiteBrowser(Main.this,c,id);root.addView(site);view.setVisibility(View.GONE);
            });}
            @JavascriptInterface public void pickFile(String id){ui.post(()->{
                if(web!=view)return;fileChat=id;
                try{startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),14);}
                catch(ActivityNotFoundException e){notice("No file picker available.");}
            });}
            @JavascriptInterface public void saveFile(String id,String key,String name){ui.post(()->{
                if(web!=view)return;fileChat=id;fileKey=key;
                try{startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE,name),15);}
                catch(ActivityNotFoundException e){notice("No file picker available.");}
            });}
            @JavascriptInterface public void dictate(){ui.post(()->{
                if(web!=view)return;
                try{startActivityForResult(new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM),12);}
                catch(ActivityNotFoundException e){notice("Speech input is unavailable on this phone.");}
            });}
            @JavascriptInterface public void watch(){ui.post(()->{
                if(web!=view)return;
                if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},13);
                try{startForegroundService(new Intent(Main.this,TaskWatch.class));}
                catch(RuntimeException e){notice("Keep Zodex open for approval requests.");}
            });}
            @JavascriptInterface public void request(int key,String route,String json){
                if(!route.matches("list|chat|task|send|stop|review|archive|browser|file"))return;
                pool.execute(()->{
                    String data;
                    try{data=c.post(route,new JSONObject(json)).toString();}
                    catch(Exception e){data="{\"error\":"+JSONObject.quote(e.getMessage()==null?"Check your connection and desktop sharing.":e.getMessage())+"}";}
                    String js="receive("+key+","+JSONObject.quote(data)+")";
                    ui.post(()->{if(web==view)view.evaluateJavascript(js,null);});
                });
            }
        },"Phone");
        view.loadUrl("file:///android_asset/chat.html");
    }
    void menu(){
        new AlertDialog.Builder(this).setTitle(account.name+" · "+account.host).setItems(new String[]{"Check for updates","Refresh","Unpair this device"},(d,i)->{
            if(i==0){if(update!=null)offer();else check(true);}
            if(i==1)web.evaluateJavascript("refresh()",null);
            if(i==2)new AlertDialog.Builder(this).setTitle("Unpair this phone?").setMessage("If offline, also remove this device in Workspace → Sync.")
            .setNegativeButton("Cancel",null).setPositiveButton("Unpair",(dialog,which)->{
                stopService(new Intent(this,TaskWatch.class));Connection previous=account;account=null;getSharedPreferences(Connection.KEY,0).edit().clear().apply();pair(null);
                pool.execute(()->{try{previous.post("logout",new JSONObject());}catch(Exception ignored){}});
            }).show();
        }).show();
    }
    void check(boolean manual){
        if(checking)return;
        SharedPreferences prefs=getSharedPreferences("updates",0);
        if(!manual && System.currentTimeMillis()-prefs.getLong("checked",0)<21600000)return;
        checking=true;pool.execute(()->{
            try{
                JSONObject result=Updates.check(this);prefs.edit().putLong("checked",System.currentTimeMillis()).apply();
                ui.post(()->{checking=false;update=result;if(isFinishing() || isDestroyed())return;if(result!=null)offer();else if(manual)notice("Zodex is up to date.");});
            }catch(Exception e){ui.post(()->{checking=false;if(manual)notice("Update check failed: "+e.getMessage());});}
        });
    }
    void offer(){
        new AlertDialog.Builder(this).setTitle("Update Zodex?").setMessage("Android build "+update.optInt("code")+" is available. Zodex will verify the download before Android asks to install it.")
        .setNegativeButton("Later",null).setPositiveButton("Update",(d,i)->{
            notice("Preparing update…");pool.execute(()->{try{Updates.install(this,update);}catch(Exception e){ui.post(()->notice(e.getMessage()));}});
        }).show();
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if((request==14||request==15)&&result==RESULT_OK&&data!=null&&web!=null&&fileChat!=null){
            Uri uri=data.getData();if(uri==null||!"content".equals(uri.getScheme()))return;
            Connection c=account;WebView view=web;String id=fileChat,key=fileKey;fileChat=null;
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
                        ui.post(()->{if(web==view)view.evaluateJavascript("uploaded("+JSONObject.quote(id)+","+JSONObject.quote(target)+")",null);});
                    }else{
                        byte[] bytes=Base64.decode(c.post("file",payload.put("key",key)).getString("data"),Base64.DEFAULT);
                        try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){out.write(bytes);}
                        ui.post(()->notice("File saved."));
                    }
                }catch(Exception e){ui.post(()->notice("File transfer failed: "+e.getMessage()));}
            });
        }
        if(request==12 && result==RESULT_OK && data!=null && web!=null){
            java.util.ArrayList<String> words=data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
            if(words!=null && !words.isEmpty())web.evaluateJavascript("dictated("+JSONObject.quote(words.get(0))+")",null);
        }
    }
    void closeSite(){
        if(site==null)return;
        root.removeView(site);site.dispose();site=null;
        if(web!=null){web.setVisibility(View.VISIBLE);web.evaluateJavascript("refresh()",null);}
    }
    @Override protected void onResume(){super.onResume();if(site!=null)site.page.onResume();if(web!=null){web.onResume();web.evaluateJavascript("window.refresh && refresh()",null);}}
    @Override protected void onPause(){if(site!=null)site.page.onPause();if(web!=null)web.onPause();super.onPause();}
    @Override protected void onDestroy(){closeSite();root.removeAllViews();if(web!=null){web.destroy();web=null;}pool.shutdownNow();super.onDestroy();}
    @Override public void onBackPressed(){if(site!=null)site.back();else if(web!=null)web.evaluateJavascript("back()",null);else super.onBackPressed();}
}
