package io.github.fjlevrais.zodex;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.util.concurrent.*;
import org.json.*;

public final class Main extends Activity {
    static final int BASE=0xff181818, PANEL=0xff282828, ACCENT=0xfff3f3f3, INK=0xfff5f5f5, MUTED=0xffacacac;
    static final int FILL=-1, WRAP=-2;
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService pool=Executors.newFixedThreadPool(3);
    Connection account;
    LinearLayout root, feed;
    ScrollView scroll;
    TextView status, title;
    EditText input;
    TextView submit,projectButton;
    String project="",grant="",taskGrant="";
    boolean taskChat,working;
    JSONObject update;
    String chatId, snapshot="";
    boolean sending, polling, resumed, checking;
    int revision, page;

    int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    LinearLayout column(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
    LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
    GradientDrawable bg(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(dp(radius));return d;}
    TextView label(String s,int size,int color,boolean bold){
        TextView v=new TextView(this);v.setText(s);v.setTextSize(size);v.setTextColor(color);v.setIncludeFontPadding(false);
        v.setLineSpacing(dp(3),1);if(bold)v.setTypeface(Typeface.create("sans-serif-medium",0));return v;
    }
    TextView action(String s,boolean primary,Runnable click){
        TextView b=label(s,14,primary?BASE:INK,true);b.setGravity(Gravity.CENTER); b.setMinHeight(dp(48));
        b.setPadding(dp(16),dp(10),dp(16),dp(10));b.setBackground(bg(primary?ACCENT:PANEL,17));
        b.setOnClickListener(v->click.run());b.setFocusable(true);return b;
    }
    EditText field(String hint){
        EditText edit=new EditText(this);edit.setHint(hint);edit.setHintTextColor(MUTED);edit.setTextColor(INK);edit.setTextSize(16);
        edit.setBackground(bg(PANEL,16));edit.setMinHeight(dp(52));edit.setPadding(dp(16),dp(12),dp(16),dp(12));edit.setMaxLines(5);
        edit.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        return edit;
    }
    void add(LinearLayout container,View v,int top){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(FILL,WRAP);p.topMargin=dp(top);container.addView(v,p);
    }
    void flex(LinearLayout l,View v){l.addView(v,new LinearLayout.LayoutParams(0,WRAP,1));}
    void notice(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    void error(Exception e){status.setText(e instanceof java.net.SocketException || e instanceof java.net.SocketTimeoutException ? "Offline · Check your connection and desktop sharing" : String.valueOf(e.getMessage()));}

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        root=column();root.setBackgroundColor(BASE);setContentView(root);
        root.setOnApplyWindowInsetsListener((v,w)->{
            int left=w.getSystemWindowInsetLeft(),top=w.getSystemWindowInsetTop(),right=w.getSystemWindowInsetRight(),bottom=w.getSystemWindowInsetBottom();
            if(Build.VERSION.SDK_INT>=30){
                Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                left=i.left;top=i.top;right=i.right;bottom=i.bottom;
            }
            v.setPadding(left+dp(20),top+dp(16),right+dp(20),bottom+dp(14));return w;
        });
        try{account=Connection.load(this);}catch(Exception e){notice("Please pair again.");}
        if(account!=null) home();else pair(Intent.ACTION_VIEW.equals(getIntent().getAction())?getIntent().getDataString():null);
        check(false);
    }
    void layout(String heading){
        page++;revision=0;snapshot="";root.removeAllViews();
        LinearLayout header=row();
        if(chatId!=null) header.addView(action("‹",false,()->{if(!sending)home();}));
        else {ImageView mark=new ImageView(this);mark.setImageResource(getApplicationInfo().icon);header.addView(mark,dp(36),dp(36));}
        title=label(heading,21,INK,true);title.setPadding(dp(10),0,dp(8),0);title.setMaxLines(1);title.setEllipsize(android.text.TextUtils.TruncateAt.END);flex(header,title);
        header.addView(action("Menu",false,this::menu));add(root,header,0);
        status=label("",13,ACCENT,false);add(root,status,14);
        scroll=new ScrollView(this);feed=column();feed.setPadding(0,dp(6),0,dp(20));scroll.addView(feed,FILL,WRAP);
        root.addView(scroll,new LinearLayout.LayoutParams(FILL,0,1));
    }
    void pair(String link){
        chatId=null;layout("Zodex");status.setText("DEVICE SETUP");
        add(feed,label("Continue on\nyour phone.",34,INK,true),30);
        add(feed,label("On your PC, open Workspace → Sync. For mobile data or another Wi-Fi, choose Internet and start sharing. Then choose Pair Android.",16,MUTED,false),18);
        add(feed,label("Scan the QR with your camera, or paste the private link here.",15,MUTED,false),14);
        EditText invite=field("zodex://pair/…");invite.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        invite.setSingleLine(true);if(link!=null)invite.setText(link);add(feed,invite,24);
        add(feed,action("Pair with desktop",true,()->{
            if(sending)return;
            String value=invite.getText().toString();sending=true;status.setText("Connecting…");
            pool.execute(()->{
                try{Connection c=Connection.pair(value);c.save(this);ui.post(()->{account=c;sending=false;getIntent().setData(null);home();});}
                catch(Exception e){ui.post(()->{sending=false;error(e);});}
            });
        }),14);
        add(feed,label("Only pair with your own PC. Your provider key stays there.",13,MUTED,false),18);
    }
    void home(){
        working=false;taskChat=false;chatId=null;layout("Zodex");status.setText("Connecting to "+account.name+"…");
        projectButton=action("＋  New PC task",true,()->{
            if(grant.isEmpty()){
                new AlertDialog.Builder(this).setTitle("Choose a project on your PC")
                  .setMessage("In Workspace → Sync, select Choose project beside this phone. Pick a folder and confirm Allow tasks. Return here and tap Refresh.")
                  .setNegativeButton("Close",null).setPositiveButton("Refresh",(d,i)->refresh()).show();
            }else open("","New task",grant);
        });
        add(root,projectButton,10);
        add(root,action("＋  Text chat",false,()->open("","New chat","")),8);refresh();
    }
    void open(String id,String name,String access){
        taskGrant=access;taskChat=!access.isEmpty();working=false;
        chatId=id;layout(name);status.setText(taskChat?"PC  /  "+project:account.name+"  ·  Text only");
        LinearLayout compose=row();compose.setBackground(bg(PANEL,24));compose.setPadding(dp(2),dp(6),dp(6),dp(6));
        input=field(taskChat?"Ask Zodex to do something…":"Message Zodex");flex(compose,input);
        submit=action("↑",true,()->{if(working && taskChat)stopTask();else send();});submit.setTextSize(20);submit.setContentDescription("Send");
        compose.addView(submit,dp(48),dp(48));add(root,compose,10);
        if(id.isEmpty()){
            add(feed,label(taskChat?"What should we work on?":"What’s on your mind?",26,INK,true),36);
            add(feed,label(taskChat?"Tasks run in the background on your PC in "+project+". You can leave this chat while Zodex works.":"Text only. Use New PC task to edit files or run commands.",15,MUTED,false),12);
        }else refresh();
    }
    void stopTask(){
        if(sending || !working || !taskChat)return;
        Connection c=account;String id=chatId;int current=page;
        pool.execute(()->{
            try{c.post("stop",new JSONObject().put("id",id));ui.post(()->{if(current==page)refresh();});}
            catch(Exception e){ui.post(()->{if(current==page)error(e);});}
        });
    }
    void render(JSONObject result) throws Exception {
        working=result.optBoolean("working");
        if(chatId==null){
            project=result.optString("project","");grant=result.optString("grant","");
            status.setText(account.name+"  ·  "+(grant.isEmpty()?"Connected":"PC  /  "+project));
            projectButton.setText(grant.isEmpty()?"Set up PC tasks":"＋  New PC task");
        }else{
            String context=taskChat?"PC  /  "+result.optString("project",project):"Text only";
            status.setText(context+(working?"  ·  Working…":result.optBoolean("interrupted")?"  ·  Interrupted — check the project":""));
            submit.setText(working && taskChat?"■":"↑");submit.setContentDescription(working && taskChat?"Stop task":"Send");
        }
        if(result.toString().equals(snapshot))return;
        snapshot=result.toString();feed.removeAllViews();
        if(chatId==null){
            JSONArray list=result.getJSONArray("chats");
            if(list.length()==0){
                add(feed,label("What should we work on?",26,INK,true),36);
                add(feed,label(grant.isEmpty()?"Choose a project in Workspace → Sync on your PC to let Zodex work on files.":"Send a task to "+project+". Your PC runs it in the background.",16,MUTED,false),12);
            }
            else add(feed,label("Recent",14,MUTED,true),16);
            for(int i=0;i<list.length();i++){
                JSONObject item=list.getJSONObject(i);String id=item.getString("id"), name=item.getString("title");
                LinearLayout card=column();card.setPadding(dp(4),dp(10),dp(4),dp(10));
                TextView heading=label(name,17,INK,true);heading.setMaxLines(2);add(card,heading,0);
                CharSequence date=android.text.format.DateUtils.getRelativeTimeSpanString(item.getLong("updated"));
                add(card,label(item.optString("project","Text chat")+"  ·  "+(item.optBoolean("working")?"Working…":date),13,MUTED,false),6);
                card.setOnClickListener(v->open(id,name,item.has("project")?"existing":""));add(feed,card,4);
            }
        } else {
            title.setText(result.getString("title"));JSONArray list=result.getJSONArray("messages");revision=list.length();
            if(taskChat)taskGrant=result.getString("grant");
            for(int i=0;i<revision;i++){
                JSONObject item=list.getJSONObject(i);boolean mine=item.getString("role").equals("user");
                TextView text=label(item.getString("content"),16,INK,false);text.setTextIsSelectable(true);
                if(mine){
                    text.setPadding(dp(14),dp(12),dp(14),dp(12));text.setBackground(bg(PANEL,18));
                    LinearLayout bubble=row();bubble.setGravity(Gravity.END);bubble.setPadding(dp(34),0,0,0);bubble.addView(text,WRAP,WRAP);add(feed,bubble,20);
                }else add(feed,text,20);
            }
            if(working)add(feed,label(taskChat?"Working on your PC…":"Replying…",14,MUTED,false),18);
            scroll.post(()->scroll.fullScroll(View.FOCUS_DOWN));
        }
    }
    void refresh(){
        if(polling || sending || account==null || "".equals(chatId))return;
        int current=page;Connection c=account;String id=chatId;polling=true;
        pool.execute(()->{
            try{
                JSONObject result=id==null?c.post("list",new JSONObject()):c.post("chat",new JSONObject().put("id",id));
                ui.post(()->{polling=false;if(page!=current || sending)return;try{render(result);}catch(Exception e){error(e);}});
            } catch(Exception e){ui.post(()->{polling=false;if(page==current && !sending)error(e);});}
        });
    }
    void send(){
        String text=input.getText().toString().trim();
        if(sending || working || text.isEmpty() || (!chatId.isEmpty() && revision==0))return;
        sending=true;page++;input.setEnabled(false);status.setText("Waiting for Zodex…");
        pool.execute(()->{
            try{
                JSONObject result=account.post(taskChat?"task":"send",new JSONObject().put("text",text).put("id",chatId).put("revision",revision).put("grant",taskGrant));
                ui.post(()->{sending=false;input.setEnabled(true);input.setText("");try{chatId=result.getString("id");render(result);}catch(Exception e){error(e);}});
            }catch(Exception e){ui.post(()->{sending=false;input.setEnabled(true);error(e);notice(String.valueOf(e.getMessage()));});}
        });
    }
    void menu(){
        String[] items=account==null?new String[]{"Check for updates"}:new String[]{"Check for updates","Refresh","Unpair this device"};
        new AlertDialog.Builder(this).setTitle(account==null?"Zodex Android":account.name+" · "+account.host).setItems(items,(d,i)->{
            if(i==0){if(update!=null)offer();else check(true);}
            if(i==1)refresh();
            if(i==2 && !sending)new AlertDialog.Builder(this).setTitle("Unpair this phone?").setMessage("If offline, also remove this device in Workspace → Sync.")
            .setNegativeButton("Cancel",null).setPositiveButton("Unpair",(dialog,which)->{
                Connection previous=account;account=null;getSharedPreferences(Connection.KEY,0).edit().clear().apply();pair(null);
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
    final Runnable timer=new Runnable(){public void run(){if(resumed){refresh();ui.postDelayed(this,working?1800:4500);}}};
    @Override protected void onResume(){super.onResume();resumed=true;ui.post(timer);}
    @Override protected void onPause(){resumed=false;ui.removeCallbacks(timer);super.onPause();}
    @Override protected void onDestroy(){pool.shutdownNow();super.onDestroy();}
    @Override public void onBackPressed(){if(chatId!=null){if(!sending)home();}else super.onBackPressed();}
}
