package io.github.fjlevrais.zodex;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import java.util.concurrent.*;
import org.json.*;

/** Poll only while a phone task is running. Decisions require opening the authenticated chat. */
public final class TaskWatch extends Service {
    final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    NotificationManager notifications;
    String last="";
    int failures;
    public IBinder onBind(Intent intent){return null;}
    Notification message(String channel,String text){
        Intent open=new Intent(this,Main.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return new Notification.Builder(this,channel).setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("Zodex").setContentText(text).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE)).setAutoCancel(true).build();
    }
    @Override public void onCreate(){
        super.onCreate();notifications=getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(new NotificationChannel("task","PC task progress",NotificationManager.IMPORTANCE_LOW));
        notifications.createNotificationChannel(new NotificationChannel("review","Approval requests",NotificationManager.IMPORTANCE_HIGH));
        startForeground(60,message("task","Working on your PC"));
        worker.scheduleWithFixedDelay(this::poll,1,5,TimeUnit.SECONDS);
    }
    @Override public int onStartCommand(Intent intent,int flags,int id){return START_NOT_STICKY;}
    @Override public void onTimeout(int startId,int type){stopSelf();}
    void poll(){
        try{
            Connection c=Connection.load(this);if(c==null){stopSelf();return;}
            JSONArray chats=c.post("list",new JSONObject()).getJSONArray("chats");
            failures=0;String review="";boolean running=false;
            for(int i=0;i<chats.length();i++){
                JSONObject chat=chats.getJSONObject(i);
                if(chat.has("project") && chat.optBoolean("working")){running=true;review=chat.optString("review","");break;}
            }
            if(worker.isShutdown())return;
            if(!review.equals(last)){
                if(review.isEmpty())notifications.cancel(61);
                else notifications.notify(61,message("review","A PC task needs your response. Tap to review."));
                last=review;
            }
            if(!running)stopSelf();
        }catch(Exception e){if(++failures>=15)stopSelf();}
    }
    @Override public void onDestroy(){worker.shutdownNow();notifications.cancel(61);super.onDestroy();}
}
