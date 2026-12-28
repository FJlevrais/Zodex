package io.github.fjlevrais.zodex;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import java.util.concurrent.*;
import org.json.*;

/** Poll only while a phone task is running. Decisions require opening the authenticated chat. */
public final class TaskWatch extends Service {
    static final String OPEN="io.github.fjlevrais.zodex.OPEN_TASK";
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    final android.os.Handler ui=new android.os.Handler(android.os.Looper.getMainLooper());
    NotificationManager notifications;
    java.util.Set<String> last=java.util.Collections.emptySet();
    int failures,start;
    volatile Connection account;
    String pairing;
    public IBinder onBind(Intent intent){return null;}
    Notification message(String channel,String text){
        Intent open=new Intent(this,Main.class).setAction(OPEN).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return new Notification.Builder(this,channel).setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Zodex").setContentText(text).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE))
            .setOngoing(channel.equals("task")).setAutoCancel(channel.equals("review")).build();
    }
    @Override public void onCreate(){
        super.onCreate();notifications=getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel("task","PC task progress",NotificationManager.IMPORTANCE_LOW));
        notifications.createNotificationChannel(new NotificationChannel("review","Approval requests",NotificationManager.IMPORTANCE_HIGH));
        notifications.cancel(61);
    }
    @Override public int onStartCommand(Intent intent,int flags,int id){
        start=id;failures=0;ui.removeCallbacksAndMessages(null);
        try{startForeground(60,message("task","Working on your PC"));schedule(id,1);}
        catch(RuntimeException e){stopSelf(id);}
        return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId,int type){stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();}
    static boolean enabled(NotificationManager manager){
        NotificationChannel review=manager.getNotificationChannel("review");
        return manager.areNotificationsEnabled()&&(review==null||review.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    void schedule(int id,int seconds){
        ui.postDelayed(()->{
            if(id!=start)return;
            if(!enabled(notifications)){stopSelf(id);return;}
            worker.execute(()->poll(id));
        },seconds*1000L);
    }
    void poll(int id){
        try{
            String data=getSharedPreferences(Connection.KEY,0).getString("data",null);
            if(data==null){stopSelf(id);return;}
            if(!data.equals(pairing)){
                account=Connection.load(this);pairing=data;
            }
            if(account==null||worker.isShutdown()){stopSelf(id);return;}
            JSONArray chats=account.post("list",new JSONObject().put("tasksOnly",true)).getJSONArray("chats");
            java.util.Set<String> reviews=new java.util.HashSet<>();boolean running=false;
            for(int i=0;i<chats.length();i++){
                JSONObject chat=chats.getJSONObject(i);
                if(chat.isNull("project")||!chat.optBoolean("working"))continue;
                running=true;
                if(!chat.isNull("review")&&!chat.optString("review").isEmpty())reviews.add(chat.getString("review"));
            }
            if(!running){stopSelf(id);return;}
            ui.post(()->{
                if(id!=start)return;
                failures=0;
                if(reviews.isEmpty()&&!last.isEmpty())notifications.cancel(61);
                else if(!last.containsAll(reviews)){
                    try{notifications.notify(61,message("review","A PC task needs your response. Tap to review."));}
                    catch(SecurityException denied){stopSelf(id);return;}
                }
                last=reviews;schedule(id,reviews.isEmpty()?5:12);
            });
        }catch(Connection.Unpaired e){stopSelf(id);}
        catch(Exception e){ui.post(()->{
            if(id!=start)return;
            if(++failures>=7)stopSelf(id);else schedule(id,Math.min(60,5<<(failures-1)));
        });}
    }
    @Override public void onDestroy(){
        start=0;ui.removeCallbacksAndMessages(null);worker.shutdownNow();
        if(account!=null)account.close();
        notifications.cancel(61);stopForeground(STOP_FOREGROUND_REMOVE);super.onDestroy();
    }
}
