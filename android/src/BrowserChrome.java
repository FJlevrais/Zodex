package io.github.fjlevrais.zodex;

import android.app.Dialog;
import android.content.*;
import android.content.res.ColorStateList;
import android.graphics.*;
import android.graphics.drawable.*;
import android.net.Uri;
import android.text.InputType;
import android.text.TextUtils;
import android.view.*;
import android.view.inputmethod.EditorInfo;
import android.widget.*;
import org.json.JSONObject;

/** Native browser controls, outside the page and its JavaScript context. */
final class BrowserChrome {
    enum Icon { CLOSE, BACK, FORWARD, HOME, REFRESH, CHAT, WEB, PC, EDIT, COPY, SHARE }
    final SiteBrowser browser;
    final Main main;
    final boolean preview;
    final String home;
    final int base,ink,muted,accent,surface,line;
    final TextView title,subtitle;
    final View forward,progress;
    final LinearLayout bottom;
    Dialog editor;
    String current;

    BrowserChrome(SiteBrowser browser,String home){
        this.browser=browser;this.main=browser.main;this.home=home;preview=browser.pc!=null;
        int bg=0xff111419,highlight=0xff75e5cb;
        try{
            JSONObject theme=new JSONObject(main.getSharedPreferences(Connection.KEY,0).getString("palette","{}"));
            bg=Color.parseColor(theme.getString("pane"));highlight=Color.parseColor(theme.getString("accent"));
        }catch(Exception ignored){}
        base=bg;
        boolean light=Color.luminance(base)>.18;
        ink=light?0xff11151a:0xfff4f6fa;
        accent=contrast(base,highlight)>=3?highlight:ink;
        muted=mix(base,ink,.69f);surface=mix(base,ink,.075f);line=mix(base,ink,.13f);
        browser.setBackgroundColor(base);
        LinearLayout top=row();top.setPadding(dp(6),dp(6),dp(12),dp(4));
        browser.addView(top,new LinearLayout.LayoutParams(-1,dp(60)));
        action(top,Icon.CLOSE,"Close browser",main::closeSite,false);
        LinearLayout pill=row();pill.setPadding(dp(10),0,dp(12),0);
        pill.setBackground(ripple(surface,dp(24)));pill.setOnClickListener(v->edit());
        LinearLayout.LayoutParams fill=new LinearLayout.LayoutParams(0,dp(48),1);fill.leftMargin=dp(4);top.addView(pill,fill);
        View mark=icon(preview?Icon.PC:Icon.WEB,accent,18);
        mark.setBackground(shape(mix(surface,accent,.13f),dp(16)));pill.addView(mark,dp(32),dp(32));
        LinearLayout address=new LinearLayout(main);address.setOrientation(LinearLayout.VERTICAL);
        address.setPadding(dp(10),0,dp(6),0);pill.addView(address,new LinearLayout.LayoutParams(0,-2,1));
        title=text("",14,ink);title.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        subtitle=text("",11,muted);address.addView(title);address.addView(subtitle);
        pill.addView(icon(Icon.EDIT,muted,16),dp(20),dp(24));
        FrameLayout track=new FrameLayout(main);track.setBackgroundColor(line);
        browser.addView(track,-1,dp(2));progress=new View(main);progress.setBackgroundColor(accent);
        progress.setPivotX(0);progress.setScaleX(0);track.addView(progress,-1,-1);
        bottom=row();bottom.setPadding(dp(5),dp(4),dp(10),dp(4));
        action(bottom,Icon.BACK,"Back",browser::back,true);
        forward=action(bottom,Icon.FORWARD,"Forward",browser.page::goForward,true);
        action(bottom,Icon.HOME,preview?"Project home":"First page",()->browser.page.loadUrl(home),true);
        action(bottom,Icon.REFRESH,"Refresh",browser.page::reload,true);
        LinearLayout chat=row();chat.setGravity(Gravity.CENTER);chat.setBackground(ripple(mix(base,accent,.15f),dp(24)));
        chat.setContentDescription("Return to chat");chat.setOnClickListener(v->main.closeSite());
        chat.addView(icon(Icon.CHAT,accent,19),dp(22),dp(24));
        TextView label=text("Chat",13,accent);label.setPadding(dp(5),0,0,0);chat.addView(label);
        bottom.addView(chat,dp(84),dp(48));
        update(home);
    }
    void attach(){
        View divider=new View(main);divider.setBackgroundColor(line);browser.addView(divider,-1,1);
        browser.addView(bottom,new LinearLayout.LayoutParams(-1,dp(56)));
    }
    void update(String url){
        if(browser.closed||url==null||(preview&&!url.startsWith(home)))return;
        current=url;Uri uri=Uri.parse(url);
        title.setText(preview?"PC preview":uri.getEncodedAuthority());
        String path=uri.getEncodedPath();
        subtitle.setText(path==null||path.equals("/")||path.isEmpty()?preview?"Project home":"HTTPS":path);
        forward.setEnabled(browser.page.canGoForward());forward.setAlpha(forward.isEnabled()?1f:.28f);
    }
    void loading(int percent){
        progress.animate().cancel();
        if(percent<100){progress.setAlpha(1);progress.animate().scaleX(Math.max(.04f,percent/100f)).setDuration(120);}
        else progress.animate().scaleX(1).alpha(0).setDuration(220).withEndAction(()->progress.setScaleX(0));
    }
    void edit(){
        if(editor!=null||browser.closed)return;
        Dialog sheet=editor=new Dialog(main);sheet.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout content=new LinearLayout(main);content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(18),dp(12),dp(18),dp(20));content.setBackground(shape(base,dp(24)));
        LinearLayout header=row();header.addView(text(preview?"Project path or website":"Website address",16,ink),new LinearLayout.LayoutParams(0,-2,1));
        action(header,Icon.CLOSE,"Cancel",sheet::dismiss,false);content.addView(header);
        EditText field=new EditText(main);field.setSingleLine();field.setTextColor(ink);field.setTextSize(16);
        field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);field.setTextDirection(View.TEXT_DIRECTION_LTR);
        field.setBackground(shape(surface,dp(14)));field.setPadding(dp(14),0,dp(14),0);
        field.setText(preview?current.substring(home.length()-1):current);field.selectAll();content.addView(field,-1,dp(54));
        LinearLayout actions=row();actions.setPadding(0,dp(12),0,0);content.addView(actions);
        if(!preview){
            action(actions,Icon.COPY,"Copy link",()->{
                main.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Website",current));sheet.dismiss();
                if(android.os.Build.VERSION.SDK_INT<33)main.notice("Link copied");
            },false);
            action(actions,Icon.SHARE,"Share link",()->{
                sheet.dismiss();main.startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,current),"Share link"));
            },false);
        }
        actions.addView(new Space(main),new LinearLayout.LayoutParams(0,1,1));
        Runnable submit=()->{
            String value=field.getText().toString().trim();
            if(preview&&value.startsWith("/")&&!value.startsWith("//")&&!value.contains("\\")){
                sheet.dismiss();browser.page.loadUrl(home+value.substring(1));return;
            }
            String url=SiteBrowser.address(value.contains("://")?value:"https://"+value);
            if(url==null){field.setError("Enter a valid website address");return;}
            sheet.dismiss();if(preview)main.openWebsite(url);else browser.page.loadUrl(url);
        };
        TextView go=text("Open  →",15,ink);go.setGravity(Gravity.CENTER);go.setBackground(ripple(mix(base,accent,.22f),dp(24)));
        go.setOnClickListener(v->submit.run());actions.addView(go,dp(110),dp(48));
        field.setOnEditorActionListener((v,id,event)->{if(id!=EditorInfo.IME_ACTION_GO)return false;submit.run();return true;});
        sheet.setOnDismissListener(d->editor=null);sheet.setContentView(content);
        Window window=sheet.getWindow();window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setGravity(Gravity.BOTTOM);window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE|WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        field.requestFocus();sheet.show();window.setLayout(Math.min(dp(560),main.root.getWidth()-dp(16)),-2);
    }
    int dp(int n){return Math.round(n*main.getResources().getDisplayMetrics().density);}
    static float contrast(int a,int b){float x=Color.luminance(a),y=Color.luminance(b);return (Math.max(x,y)+.05f)/(Math.min(x,y)+.05f);}
    static int mix(int a,int b,float t){return Color.rgb(Math.round(Color.red(a)*(1-t)+Color.red(b)*t),Math.round(Color.green(a)*(1-t)+Color.green(b)*t),Math.round(Color.blue(a)*(1-t)+Color.blue(b)*t));}
    GradientDrawable shape(int color,int radius){GradientDrawable d=new GradientDrawable();d.setColor(color);d.setCornerRadius(radius);return d;}
    RippleDrawable ripple(int color,int radius){return new RippleDrawable(ColorStateList.valueOf((ink&0xffffff)|0x25000000),shape(color,radius),shape(Color.WHITE,radius));}
    LinearLayout row(){LinearLayout row=new LinearLayout(main);row.setGravity(Gravity.CENTER_VERTICAL);return row;}
    TextView text(String value,int size,int color){
        TextView label=new TextView(main);label.setSingleLine();label.setEllipsize(TextUtils.TruncateAt.END);
        label.setTextDirection(View.TEXT_DIRECTION_LTR);label.setTextColor(color);label.setTextSize(size);label.setText(value);label.setIncludeFontPadding(false);return label;
    }
    View action(LinearLayout row,Icon symbol,String name,Runnable click,boolean stretch){
        View button=icon(symbol,ink,23);button.setContentDescription(name);button.setFocusable(true);
        button.setBackground(ripple(Color.TRANSPARENT,dp(24)));button.setOnClickListener(v->click.run());
        row.addView(button,new LinearLayout.LayoutParams(stretch?0:dp(48),dp(48),stretch?1:0));return button;
    }
    View icon(Icon symbol,int color,int size){
        return new View(main){
            final Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
            final Path path=new Path();
            {setWillNotDraw(false);p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);p.setColor(color);p.setStrokeWidth(1.85f);}
            @Override protected void onDraw(Canvas c){
                float scale=dp(size)/24f;c.save();c.translate(getWidth()/2f,getHeight()/2f);c.scale(scale,scale);c.translate(-12,-12);path.reset();
                switch(symbol){
                    case CLOSE:c.drawLine(6,6,18,18,p);c.drawLine(18,6,6,18,p);break;
                    case BACK:case FORWARD:if(symbol==Icon.FORWARD)c.scale(-1,1,12,12);path.moveTo(15,5);path.lineTo(8,12);path.lineTo(15,19);break;
                    case HOME:path.moveTo(3,10);path.lineTo(12,3);path.lineTo(21,10);path.lineTo(21,20);path.lineTo(15,20);path.lineTo(15,14);path.lineTo(9,14);path.lineTo(9,20);path.lineTo(3,20);path.close();break;
                    case REFRESH:c.drawArc(3.5f,3.5f,20.5f,20.5f,15,310,false,p);path.moveTo(20,3);path.lineTo(20,8);path.lineTo(15,8);break;
                    case CHAT:path.moveTo(7,18);path.lineTo(3,21);path.lineTo(3,7);path.quadTo(3,4,6,4);path.lineTo(18,4);path.quadTo(21,4,21,7);path.lineTo(21,15);path.quadTo(21,18,18,18);path.close();c.drawLine(8,9,16,9,p);c.drawLine(8,13,13,13,p);break;
                    case WEB:c.drawCircle(12,12,9,p);c.drawOval(8,3,16,21,p);c.drawLine(3,12,21,12,p);break;
                    case PC:c.drawRoundRect(2,4,22,17,2,2,p);c.drawLine(12,17,12,21,p);c.drawLine(8,21,16,21,p);break;
                    case EDIT:path.moveTo(4,20);path.lineTo(5,15);path.lineTo(17,3);path.lineTo(21,7);path.lineTo(9,19);path.close();c.drawLine(14,6,18,10,p);break;
                    case COPY:c.drawRoundRect(8,8,21,21,3,3,p);path.moveTo(15,5);path.quadTo(15,3,12,3);path.lineTo(6,3);path.quadTo(3,3,3,6);path.lineTo(3,12);path.quadTo(3,15,5,15);break;
                    case SHARE:path.moveTo(5,11);path.lineTo(5,21);path.lineTo(19,21);path.lineTo(19,11);path.moveTo(8,7);path.lineTo(12,3);path.lineTo(16,7);c.drawLine(12,3,12,15,p);break;
                }
                c.drawPath(path,p);c.restore();
            }
        };
    }
}
