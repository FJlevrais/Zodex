package io.github.fjlevrais.zodex;

import android.app.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.widget.*;
import java.io.IOException;
import java.util.concurrent.*;
import org.json.JSONObject;

/** The approved Electron window only. All project operations stay on the PC. */
public final class Live extends Activity {
    final Handler ui=new Handler(Looper.getMainLooper());
    final ExecutorService frames=Executors.newSingleThreadExecutor(), inputs=Executors.newSingleThreadExecutor();
    Connection connection;
    Surface surface;
    TextView status, mode;
    String session="", digest="", draft="";
    volatile int generation;
    boolean visible, pan;
    int width,height,queued;
    long lastInput;
    int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    TextView button(LinearLayout bar,String name,Runnable task){
        TextView v=new TextView(this);v.setText(name);v.setTextSize(14);v.setTextColor(Main.INK);
        v.setGravity(Gravity.CENTER);v.setPadding(dp(14),0,dp(14),0);v.setMinWidth(dp(48));
        GradientDrawable bg=new GradientDrawable();bg.setColor(Main.PANEL);bg.setCornerRadius(dp(14));v.setBackground(bg);
        v.setOnClickListener(view->task.run());v.setFocusable(true);
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,dp(48));p.rightMargin=dp(6);bar.addView(v,p);return v;
    }
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        try{connection=Connection.load(this);}catch(Exception ignored){}
        if(connection==null){finish();return;}
        LinearLayout root=new LinearLayout(this);root.setOrientation(LinearLayout.VERTICAL);root.setBackgroundColor(Main.BASE);
        root.setOnApplyWindowInsetsListener((v,w)->{
            int l=w.getSystemWindowInsetLeft(),t=w.getSystemWindowInsetTop(),r=w.getSystemWindowInsetRight(),b=w.getSystemWindowInsetBottom();
            if(Build.VERSION.SDK_INT>=30){Insets i=w.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());l=i.left;t=i.top;r=i.right;b=i.bottom;}
            v.setPadding(l,t,r,b);return w;
        });
        status=new TextView(this);status.setTextSize(13);status.setTextColor(Main.ACCENT);status.setPadding(dp(12),dp(6),dp(12),dp(6));
        root.addView(status,-1,-2);surface=new Surface();root.addView(surface,new LinearLayout.LayoutParams(-1,0,1));
        HorizontalScrollView tools=new HorizontalScrollView(this);LinearLayout bar=new LinearLayout(this);bar.setPadding(dp(6),dp(6),0,dp(6));
        button(bar,"‹ Chats",this::finish);button(bar,"Type",this::type).setTextColor(Main.ACCENT);
        button(bar,"Enter",()->key("Return"));button(bar,"Esc",()->key("Escape"));
        mode=button(bar,"Pan",()->{pan=!pan;mode.setText(pan?"Scroll":"Pan");hint();});
        button(bar,"Fit",()->surface.fit());button(bar,"Fill",()->surface.fill());button(bar,"⌫",()->key("Backspace"));
        for(String key:new String[]{"Tab","Left","Right","Up","Down","Home","End","Delete"})button(bar,key,()->key(key));
        button(bar,"End access",()->send("end",null,null,0,0,0));
        tools.addView(bar);root.addView(tools,-1,-2);setContentView(root);
    }
    void hint(){status.setText(pan?"Pan mode · Drag to move the view · Pinch to zoom":"Live · Tap to click · Swipe to scroll · Pinch to zoom · Hold for right-click");}
    void type(){
        if(surface.bitmap==null)return;
        EditText edit=new EditText(this);edit.setHint("Text for the selected PC field");edit.setText(draft);edit.setSelection(draft.length());edit.setMaxLines(7);
        AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Type on PC").setView(edit)
            .setNegativeButton("Cancel",null).setPositiveButton("Insert",(d,i)->{
                draft=edit.getText().toString();if(!draft.isEmpty())send("text","text",draft,0,0,0);
            }).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);dialog.show();edit.requestFocus();
    }
    void key(String key){send("key","key",key,0,0,0);}
    void send(String type,String field,String value,int x,int y,int delta){
        if(!visible || session.isEmpty() || surface.bitmap==null)return;
        if(queued>=6){Toast.makeText(this,"Waiting for PC",Toast.LENGTH_SHORT).show();return;}
        int epoch=generation,w=width,h=height;String grant=session;queued++;lastInput=SystemClock.elapsedRealtime();
        inputs.execute(()->{
            try{
                if(epoch!=generation)return;
                JSONObject body=new JSONObject().put("session",grant).put("type",type).put("width",w).put("height",h).put("x",x).put("y",y).put("delta",delta);
                if(field!=null)body.put(field,value);
                connection.post("live",body);
                ui.post(()->{if(epoch!=generation)return;if(type.equals("end"))finish();if(type.equals("text") && draft.equals(value))draft="";});
            }catch(Exception e){ui.post(()->{if(epoch==generation)Toast.makeText(this,e.getMessage(),Toast.LENGTH_LONG).show();});}
            finally{ui.post(()->queued--);}
        });
    }
    final Runnable next=this::frame;
    void frame(){
        if(!visible)return;
        int epoch=generation;String previous=digest,grant=session;
        frames.execute(()->{
            try{
                JSONObject reply=connection.post("live",new JSONObject().put("type","frame").put("digest",previous).put("session",grant));
                Bitmap image=null;
                if(reply.has("image")){
                    byte[] data=Base64.decode(reply.getString("image"),Base64.NO_WRAP);
                    BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
                    BitmapFactory.decodeByteArray(data,0,data.length,opts);
                    if(opts.outWidth>4096 || opts.outHeight>4096)throw new IOException("Window too large");
                    image=BitmapFactory.decodeByteArray(data,0,data.length);
                    if(image==null)throw new IOException("Could not display PC window");
                }
                Bitmap result=image;String id=reply.getString("session"),stamp=reply.getString("digest");
                int w=reply.getInt("width"),h=reply.getInt("height");
                ui.post(()->{
                    if(epoch!=generation)return;
                    if(session.isEmpty())hint();session=id;digest=stamp;
                    if(result!=null){surface.bitmap=result;if(width!=w || height!=h)surface.fit();surface.invalidate();}
                    width=w;height=h;
                    ui.postDelayed(next,SystemClock.elapsedRealtime()-lastInput<5000?150:650);
                });
            }catch(Exception e){ui.post(()->{
                if(epoch!=generation)return;
                clear();status.setText(e.getMessage()+" · Retrying…");ui.postDelayed(next,3000);
            });}
        });
    }
    void clear(){generation++;session="";digest="";surface.bitmap=null;surface.invalidate();}
    @Override protected void onResume(){super.onResume();if(connection!=null){visible=true;status.setText("Connecting to Zodex on PC…");frame();}}
    @Override protected void onPause(){visible=false;ui.removeCallbacks(next);if(surface!=null)clear();super.onPause();}
    @Override protected void onDestroy(){frames.shutdownNow();inputs.shutdownNow();super.onDestroy();}

    final class Surface extends View {
        Bitmap bitmap;
        final Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG);
        final RectF rect=new RectF();
        float zoom=1,dx,dy,scroll;
        boolean multi;
        final ScaleGestureDetector pinch;
        final GestureDetector gestures;
        Surface(){
            super(Live.this);setContentDescription("Live Zodex desktop");
            pinch=new ScaleGestureDetector(Live.this,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
                @Override public boolean onScale(ScaleGestureDetector d){
                    float old=zoom;zoom=Math.max(1,Math.min(6,zoom*d.getScaleFactor()));
                    dx+=(d.getFocusX()-getWidth()/2f-dx)*(1-zoom/old);dy+=(d.getFocusY()-getHeight()/2f-dy)*(1-zoom/old);
                    place();invalidate();return true;
                }
            });pinch.setQuickScaleEnabled(false);
            gestures=new GestureDetector(Live.this,new GestureDetector.SimpleOnGestureListener(){
                @Override public boolean onDown(MotionEvent e){scroll=0;return true;}
                @Override public boolean onSingleTapConfirmed(MotionEvent e){point("tap",e,0);return true;}
                @Override public boolean onDoubleTap(MotionEvent e){point("double",e,0);return true;}
                @Override public void onLongPress(MotionEvent e){point("right",e,0);}
                @Override public boolean onScroll(MotionEvent start,MotionEvent e,float x,float y){
                    if(multi || start==null)return false;
                    if(pan){dx-=x;dy-=y;place();invalidate();}
                    else {scroll-=y*height/Math.max(1,rect.height());if(Math.abs(scroll)>=65){point("scroll",start,Math.round(scroll));scroll=0;}}
                    return true;
                }
            });
        }
        void point(String type,MotionEvent e,int delta){
            if(multi || bitmap==null || !rect.contains(e.getX(),e.getY()))return;
            int x=(int)((e.getX()-rect.left)*width/rect.width()),y=(int)((e.getY()-rect.top)*height/rect.height());
            send(type,null,null,x,y,Math.max(-2000,Math.min(2000,delta)));
        }
        void fit(){zoom=1;dx=dy=0;place();invalidate();}
        void fill(){
            if(bitmap==null)return;
            fit();zoom=Math.min(6,Math.max(getWidth()/rect.width(),getHeight()/rect.height()));
            pan=true;mode.setText("Scroll");hint();place();invalidate();
        }
        void place(){
            if(bitmap==null)return;
            float scale=zoom*Math.min((float)getWidth()/bitmap.getWidth(),(float)getHeight()/bitmap.getHeight());
            float w=bitmap.getWidth()*scale,h=bitmap.getHeight()*scale;
            float mx=Math.max(0,(w-getWidth())/2),my=Math.max(0,(h-getHeight())/2);
            dx=Math.max(-mx,Math.min(mx,dx));dy=Math.max(-my,Math.min(my,dy));
            rect.set(0,0,w,h);rect.offset((getWidth()-w)/2+dx,(getHeight()-h)/2+dy);
        }
        @Override protected void onDraw(Canvas canvas){if(bitmap!=null){place();canvas.drawBitmap(bitmap,null,rect,paint);}}
        @Override public boolean onTouchEvent(MotionEvent e){
            if(e.getActionMasked()==MotionEvent.ACTION_DOWN)multi=false;
            if(e.getPointerCount()>1)multi=true;
            pinch.onTouchEvent(e);gestures.onTouchEvent(e);return true;
        }
    }
}
