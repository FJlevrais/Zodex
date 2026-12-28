package io.github.fjlevrais.zodex;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import java.io.*;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ThreadLocalRandom;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class Updates {
    private static final String REPO="FJlevrais/Zodex";
    private static final int LIMIT=64*1024*1024;
    private static final String FEED="https://api.github.com/repos/"+REPO+"/releases?per_page=30";
    private static final String CHANNEL="https://github.com/"+REPO+"/releases/download/android-channel/android-update.json";
    private static final Pattern TAG=Pattern.compile("android-([1-9][0-9]{0,8})");
    private static final class Failure extends IOException {
        Failure(String message){super(message);}
    }
    private interface Response<T> { T read(HttpsURLConnection c,int status) throws Exception; }

    private static <T> T request(String url,SharedPreferences prefs,String etag,Response<T> response) throws Exception {
        for(int attempt=0;;attempt++){
            HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
            try {
                c.setUseCaches(false);
                c.setRequestProperty("User-Agent","Zodex-Android");
                if(etag!=null)c.setRequestProperty("If-None-Match",etag);
                c.setConnectTimeout(10000); c.setReadTimeout(30000);
                int status=c.getResponseCode();
                if(status==200 || (status==304 && etag!=null))return response.read(c,status);
                if(status==403 || status==429 || c.getHeaderField("Retry-After")!=null){
                    long now=System.currentTimeMillis();
                    long delay=c.getHeaderFieldInt("Retry-After",-1)*1000L;
                    if(delay<0)delay=c.getHeaderFieldDate("Retry-After",now+60000)-now;
                    if("0".equals(c.getHeaderField("X-RateLimit-Remaining")))
                        delay=Math.max(delay,c.getHeaderFieldLong("X-RateLimit-Reset",0)*1000L-now);
                    if(prefs!=null)prefs.edit().putLong("retryAt",now+Math.min(3600000,Math.max(1000,delay))+ThreadLocalRandom.current().nextInt(15000)).apply();
                    throw new Failure("GitHub is busy. Try again later.");
                }
                String message="GitHub returned HTTP "+status+".";
                if(status!=408 && status!=500 && status!=502 && status!=503 && status!=504)throw new Failure(message);
                throw new IOException(message);
            } catch(Failure | javax.net.ssl.SSLException e){throw e;}
            catch(IOException e){if(attempt>=1)throw e;}
            finally {c.disconnect();}
            Thread.sleep(ThreadLocalRandom.current().nextInt(500,1500));
        }
    }

    private static boolean validFile(JSONObject asset){
        long size=asset.optLong("size",-1);
        return size>0 && size<=LIMIT && Long.toString(size).equals(asset.optString("size"))
            && asset.optString("digest").matches("sha256:[a-f0-9]{64}");
    }

    private static boolean valid(JSONObject asset){
        return asset!=null && asset.optString("code").matches("[1-9][0-9]{0,8}") && validFile(asset);
    }

    private static JSONObject latest(JSONArray releases) throws Exception {
        int best=0;
        JSONObject found=null;
        for(int i=0;i<releases.length();i++){
            JSONObject release=releases.getJSONObject(i);
            if(release.optBoolean("draft")) continue;
            Matcher tag=TAG.matcher(release.getString("tag_name"));
            if(!tag.matches())continue;
            int code=Integer.parseInt(tag.group(1));
            if(code<=best)continue;
            best=code; found=null;
            JSONArray assets=release.getJSONArray("assets");
            for(int j=0;j<assets.length();j++){
                JSONObject a=assets.getJSONObject(j);
                if(!("Zodex-Android-"+code+".apk").equals(a.getString("name")))continue;
                if("uploaded".equals(a.optString("state")) && validFile(a))
                    found=new JSONObject().put("code",code).put("size",a.getLong("size")).put("digest",a.getString("digest"));
            }
        }
        if(found==null)throw new Failure("Android release metadata unavailable. Try again later.");
        return found;
    }

    // A rolling prerelease asset bypasses REST quota on shared networks. It can lag
    // the versioned releases, so it cannot establish that a device is up to date.
    private static JSONObject throttled(SharedPreferences prefs,long installed,JSONObject previous) throws Exception {
        long now=System.currentTimeMillis();
        long age=now-prefs.getLong("channelAttempt",0);
        if(age<0 || age>=60000){
            prefs.edit().putLong("channelAttempt",now).apply();
            try {
                JSONObject asset=request(CHANNEL,null,null,(c,status)->new JSONObject(Connection.read(c.getInputStream(),4096)));
                if(valid(asset) && asset.getInt("code")>installed){
                    if(previous==null || asset.getInt("code")>previous.getInt("code"))return asset;
                    if(asset.getInt("code")==previous.getInt("code") && asset.getString("digest").equals(previous.getString("digest")))return previous;
                }
            } catch(IOException | JSONException ignored){} // Channel publication is optional.
        }
        long wait=Math.max(1,prefs.getLong("retryAt",0)-now);
        throw new Failure("GitHub rate limit. Try again in "+((wait+59999)/60000)+" min.");
    }

    static synchronized JSONObject check(Context ctx) throws Exception {
        long installed=ctx.getPackageManager().getPackageInfo(ctx.getPackageName(),0).getLongVersionCode();
        SharedPreferences prefs=ctx.getSharedPreferences("android-feed-v1",0);
        long wait=prefs.getLong("retryAt",0)-System.currentTimeMillis();
        JSONObject cached=null;
        try {cached=new JSONObject(prefs.getString("asset",""));} catch(JSONException ignored){}
        final JSONObject previous=valid(cached) ? cached : null;
        if(wait>0 && wait<=3615000)return throttled(prefs,installed,previous);
        String etag=previous!=null ? prefs.getString("etag",null) : null;
        // Only reuse metadata after GitHub confirms that the feed has not changed.
        JSONObject asset;
        prefs.edit().remove("retryAt").apply();
        try {
            asset=request(FEED,prefs,etag,(c,status)->{
                if(status==304)return previous;
                JSONObject result=latest(new JSONArray(Connection.read(c.getInputStream(),4000000)));
                prefs.edit().putString("etag",c.getHeaderField("ETag")).putString("asset",result.toString()).apply();
                return result;
            });
        } catch(Failure e){
            if(prefs.contains("retryAt"))return throttled(prefs,installed,previous);
            throw e;
        }
        return asset.getInt("code")>installed ? asset : null;
    }
    static void install(Activity activity,JSONObject asset) throws Exception {
        PackageManager pm=activity.getPackageManager();
        if(!pm.canRequestPackageInstalls()){
            activity.runOnUiThread(()->activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName()))));
            throw new IOException("Allow updates from Zodex, then tap Update again.");
        }
        if(!valid(asset))throw new Failure("Check for updates again.");
        int code=asset.getInt("code");
        long size=asset.getLong("size");
        String url="https://github.com/"+REPO+"/releases/download/android-"+code+"/Zodex-Android-"+code+".apk";
        File tmp=File.createTempFile("update-",".apk",activity.getCacheDir());
        try {
            byte[] buf=new byte[32768]; int n;
            request(url,null,null,(c,status)->{
                MessageDigest hash=MessageDigest.getInstance("SHA-256");
                try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                    int total=0, count;
                    while((count=in.read(buf))!=-1){
                        if((total+=count)>size)throw new Failure("Update too large");
                        hash.update(buf,0,count);out.write(buf,0,count);
                    }
                }
                if(tmp.length()!=size)throw new IOException("Incomplete update download.");
                if(!("sha256:"+Connection.hex(hash.digest())).equals(asset.getString("digest")))throw new Failure("Update integrity check failed.");
                return null;
            });
            PackageInfo current=pm.getPackageInfo(activity.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo update=pm.getPackageArchiveInfo(tmp.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
            if(update==null || !current.packageName.equals(update.packageName) || update.getLongVersionCode()!=code || code<=current.getLongVersionCode()
                || current.signingInfo==null || update.signingInfo==null || current.signingInfo.getApkContentsSigners()==null
                || current.signingInfo.getApkContentsSigners().length==0 || !Arrays.equals(current.signingInfo.getApkContentsSigners(),update.signingInfo.getApkContentsSigners()))throw new IOException("Unexpected app, signature or version.");
            PackageInstaller pi=pm.getPackageInstaller();
            PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            params.setAppPackageName(current.packageName);
            int sessionId=pi.createSession(params);
            try(PackageInstaller.Session session=pi.openSession(sessionId)){
                try(InputStream in=new FileInputStream(tmp);OutputStream out=session.openWrite("base.apk",0,tmp.length())){
                    while((n=in.read(buf))!=-1)out.write(buf,0,n);session.fsync(out);
                }
                Intent result=new Intent(activity,Result.class);
                int flags=PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT>=31 ? PendingIntent.FLAG_MUTABLE : 0);
                session.commit(PendingIntent.getBroadcast(activity,sessionId,result,flags).getIntentSender());
            } catch(Exception e){pi.abandonSession(sessionId);throw e;}
        } finally {tmp.delete();}
    }
    public static final class Result extends BroadcastReceiver {
        public void onReceive(Context ctx,Intent intent){
            int status=intent.getIntExtra(PackageInstaller.EXTRA_STATUS,-99);
            if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
                Intent confirm=intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if(confirm!=null) ctx.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            } else if(status!=PackageInstaller.STATUS_SUCCESS) Toast.makeText(ctx,"Zodex update not installed",Toast.LENGTH_LONG).show();
        }
    }
}
