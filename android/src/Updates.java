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
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

public final class Updates {
    private static final String REPO="FJlevrais/Zodex";
    private static final int LIMIT=64*1024*1024;
    private static HttpsURLConnection open(String url) throws Exception {
        HttpsURLConnection c=(HttpsURLConnection)new URL(url).openConnection();
        c.setRequestProperty("User-Agent","Zodex-Android"); c.setConnectTimeout(10000); c.setReadTimeout(30000);
        if(c.getResponseCode()!=200){c.disconnect();throw new IOException("GitHub update check unavailable.");}
        return c;
    }
    static JSONObject check(Context ctx) throws Exception {
        long best=ctx.getPackageManager().getPackageInfo(ctx.getPackageName(),0).getLongVersionCode();
        HttpsURLConnection c=open("https://api.github.com/repos/"+REPO+"/releases?per_page=30");
        JSONArray releases;
        try {releases=new JSONArray(Connection.read(c.getInputStream(),4000000));} finally {c.disconnect();}
        JSONObject found=null;
        for(int i=0;i<releases.length();i++){
            JSONObject release=releases.getJSONObject(i);
            if(release.optBoolean("draft")) continue;
            JSONArray assets=release.getJSONArray("assets");
            for(int j=0;j<assets.length();j++){
                JSONObject a=assets.getJSONObject(j);
                Matcher match=Pattern.compile("Zodex-Android-([0-9]{1,9})\\.apk").matcher(a.getString("name"));
                if(!match.matches() || !release.getString("tag_name").equals("android-"+match.group(1)))continue;
                int code=Integer.parseInt(match.group(1));
                if(code>best && a.optString("digest").matches("sha256:[a-f0-9]{64}") && a.getLong("size")<=LIMIT){
                    best=code; found=a.put("code",code);
                }
            }
        }
        return found;
    }
    static void install(Activity activity,JSONObject asset) throws Exception {
        PackageManager pm=activity.getPackageManager();
        if(!pm.canRequestPackageInstalls()){
            activity.runOnUiThread(()->activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName()))));
            throw new IOException("Allow updates from Zodex, then tap Update again.");
        }
        int code=asset.getInt("code");
        String url="https://github.com/"+REPO+"/releases/download/android-"+code+"/Zodex-Android-"+code+".apk";
        File tmp=File.createTempFile("update-",".apk",activity.getCacheDir());
        try {
            MessageDigest hash=MessageDigest.getInstance("SHA-256");
            HttpsURLConnection c=open(url);
            byte[] buf=new byte[32768]; int n;
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(tmp)){
                int total=0;
                while((n=in.read(buf))!=-1){if((total+=n)>LIMIT)throw new IOException("Update too large");hash.update(buf,0,n);out.write(buf,0,n);}
            } finally {c.disconnect();}
            if(tmp.length()!=asset.getLong("size") || !("sha256:"+Connection.hex(hash.digest())).equals(asset.getString("digest"))) throw new IOException("Update integrity check failed.");
            PackageInfo current=pm.getPackageInfo(activity.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo update=pm.getPackageArchiveInfo(tmp.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
            if(update==null || !current.packageName.equals(update.packageName) || update.getLongVersionCode()!=code || code<=current.getLongVersionCode()
                || !Arrays.equals(current.signingInfo.getApkContentsSigners(),update.signingInfo.getApkContentsSigners()))throw new IOException("Unexpected app, signature or version.");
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
