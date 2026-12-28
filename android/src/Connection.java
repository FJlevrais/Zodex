package io.github.fjlevrais.zodex;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.regex.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.*;
import org.json.JSONObject;

final class Connection {
    static final String KEY = "zodex-sync";
    static final Pattern FUNNEL = Pattern.compile("[a-z0-9-]{1,63}(?:\\.[a-z0-9-]{1,63})+\\.ts\\.net");
    static final Pattern LOCAL = Pattern.compile("127\\.0\\.0\\.1|(?:10\\.[0-9]{1,3}|192\\.168|172\\.(?:1[6-9]|2[0-9]|3[01])|100\\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))(?:\\.[0-9]{1,3}){2}");
    final String host, pin, token, name;
    private final SSLSocketFactory sockets;

    Connection(String host, String pin, String token, String name) throws Exception {
        this.host=host; this.pin=pin; this.token=token; this.name=name;
        SSLContext tls=SSLContext.getInstance("TLS");
        tls.init(null,new TrustManager[]{new X509TrustManager(){
            public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
            public void checkClientTrusted(X509Certificate[] chain,String auth) throws CertificateException {throw new CertificateException();}
            public void checkServerTrusted(X509Certificate[] chain,String auth) throws CertificateException {
                try {
                    chain[0].checkValidity();
                    if (!hex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())).equals(pin))
                        throw new CertificateException("Desktop identity changed. Pair again.");
                } catch(GeneralSecurityException e){throw new CertificateException(e);}
            }
        }},null);
        sockets=tls.getSocketFactory();
    }
    static String hex(byte[] bytes){
        StringBuilder out=new StringBuilder();
        for(byte b:bytes) out.append(Integer.toHexString((b&255)+256).substring(1));
        return out.toString();
    }
    static String read(InputStream stream,int limit) throws IOException {
        if(stream==null) throw new IOException("No response");
        try(InputStream in=stream; ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192]; int n;
            while((n=in.read(buf))!=-1){if(out.size()+n>limit) throw new IOException("Response too large"); out.write(buf,0,n);}
            return out.toString("UTF-8");
        }
    }
    static Connection pair(String link) throws Exception {
        Matcher m=Pattern.compile("zodex://pair/([a-z0-9.-]{7,253})/([a-f0-9]{64})/([a-f0-9]{64})").matcher(link.trim());
        if(!m.matches() || !(LOCAL.matcher(m.group(1)).matches() || FUNNEL.matcher(m.group(1)).matches()))
            throw new IOException("Use a fresh link from Workspace → Sync.");
        Connection target=new Connection(m.group(1),m.group(2),"","");
        JSONObject data=target.post("pair",new JSONObject().put("code",m.group(3)).put("name",Build.MODEL));
        return new Connection(target.host,target.pin,data.getString("token"),data.getString("name"));
    }
    JSONObject post(String action,JSONObject data) throws Exception {
        int port=FUNNEL.matcher(host).matches()?8443:46327;
        HttpsURLConnection c=(HttpsURLConnection)new URL("https",host,port,"/"+action).openConnection();
        c.setSSLSocketFactory(sockets);
        // This desktop's certificate, pinned above, identifies it instead of a DNS name.
        c.setHostnameVerifier((hostname,session)->host.equals(hostname));
        c.setConnectTimeout(12000); c.setReadTimeout(action.equals("send")?135000:15000);
        c.setInstanceFollowRedirects(false); c.setUseCaches(false);
        c.setRequestMethod("POST"); c.setDoOutput(true);
        c.setRequestProperty("Content-Type","application/json");
        if(!token.isEmpty()) c.setRequestProperty("Authorization","Bearer "+token);
        byte[] bytes=data.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(bytes.length);
        try {
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            JSONObject result=new JSONObject(read(status==200?c.getInputStream():c.getErrorStream(),action.equals("preview")?11200000:4000000));
            if(status!=200) throw new IOException(result.optString("error","Desktop error "+status));
            return result;
        } finally {c.disconnect();}
    }
    private static SecretKey key() throws Exception {
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        if(ks.containsAlias(KEY)) return (SecretKey)ks.getKey(KEY,null);
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    void save(Context ctx) throws Exception {
        String value=new JSONObject().put("host",host).put("pin",pin).put("token",token).put("name",name).toString();
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key());
        byte[] encrypted=c.doFinal(value.getBytes(StandardCharsets.UTF_8));
        if(!ctx.getSharedPreferences(KEY,0).edit().putString("iv",Base64.encodeToString(c.getIV(),2))
            .putString("data",Base64.encodeToString(encrypted,2)).commit()) throw new IOException("Could not save pairing.");
    }
    static Connection load(Context ctx) throws Exception {
        android.content.SharedPreferences prefs=ctx.getSharedPreferences(KEY,0);
        if(!prefs.contains("data")) return null;
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(prefs.getString("iv",""),2)));
        JSONObject data=new JSONObject(new String(c.doFinal(Base64.decode(prefs.getString("data",""),2)),StandardCharsets.UTF_8));
        return new Connection(data.getString("host"),data.getString("pin"),data.getString("token"),data.getString("name"));
    }
}
