package dev.auwla.host;

import android.content.Context;
import android.util.AtomicFile;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * This phone's subscription to the news of the app's server: who may send, to which address, and the keys that open what arrives.
 *
 * The server closes each message with the public key and the secret it was given, so that Google, which brings it, cannot read it
 * (RFC 8291). The private key stays here. It is kept where Android makes no copy for another phone, to which nobody would send.
 */
final class PushSubscription {

    private static final String FILE = "auwla-push.json";

    /** Where Google takes a message for a phone, as any browser's address for one (RFC 8030). */
    private static final String ADDRESS = "https://fcm.googleapis.com/fcm/send/";

    /** What comes before the 65 bytes of a public key of this kind (P-256) where Java reads or writes one. */
    private static final byte[] BEFORE_KEY = {
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, (byte) 0x86, 0x48, (byte) 0xce, 0x3d, 0x02, 0x01,
        0x06, 0x08, 0x2a, (byte) 0x86, 0x48, (byte) 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    };

    private static final int SALT_BYTES = 16;
    private static final int SECRET_BYTES = 16;

    /** The app's own name for it, by which Google says whose a message is. */
    final String id;
    /** The server's public key. Only who has the private one can send. */
    final String serverKey;
    /** The secret that a server closes a message with, beside the public key. */
    final String secret;
    final String publicKey;
    private final String privateKey;
    /** Google's name for this app on this phone. It may give another one later. */
    final String token;
    /** Where the app's pages are: `https://app.example.com`, or empty. */
    final String origin;

    private PushSubscription(String id, String serverKey, String secret, String publicKey, String privateKey, String token, String origin) {
        this.id = id;
        this.serverKey = serverKey;
        this.secret = secret;
        this.publicKey = publicKey;
        this.privateKey = privateKey;
        this.token = token;
        this.origin = origin;
    }

    /** A new one, with keys of its own. It has no address until Google gives it a token. */
    static PushSubscription make(String serverKey, String origin) throws GeneralSecurityException {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        KeyPair keys = generator.generateKeyPair();
        byte[] written = keys.getPublic().getEncoded();
        byte[] secret = new byte[SECRET_BYTES];
        new SecureRandom().nextBytes(secret);
        return new PushSubscription(UUID.randomUUID().toString(), serverKey, text(secret),
                text(Arrays.copyOfRange(written, BEFORE_KEY.length, written.length)), text(keys.getPrivate().getEncoded()), "", origin);
    }

    PushSubscription with(String token) {
        return new PushSubscription(id, serverKey, secret, publicKey, privateKey, token, origin);
    }

    PushSubscription at(String origin) {
        return new PushSubscription(id, serverKey, secret, publicKey, privateKey, token, origin);
    }

    String endpoint() {
        return ADDRESS + token;
    }

    // ---- Kept on the phone. What arrives is read on another thread than the page's calls. ------

    private static AtomicFile file(Context context) {
        return new AtomicFile(new File(context.getNoBackupFilesDir(), FILE));
    }

    /** The one this phone has, or null. */
    static synchronized PushSubscription kept(Context context) {
        try {
            JSONObject kept = new JSONObject(new String(file(context).readFully(), StandardCharsets.UTF_8));
            return new PushSubscription(kept.getString("id"), kept.getString("serverKey"), kept.getString("secret"),
                    kept.getString("publicKey"), kept.getString("privateKey"), kept.getString("token"), kept.getString("origin"));
        } catch (IOException | JSONException none) {
            return null;
        }
    }

    static synchronized void keep(Context context, PushSubscription subscription) throws IOException {
        AtomicFile file = file(context);
        FileOutputStream out = file.startWrite();
        try {
            out.write(new JSONObject()
                    .put("id", subscription.id)
                    .put("serverKey", subscription.serverKey)
                    .put("secret", subscription.secret)
                    .put("publicKey", subscription.publicKey)
                    .put("privateKey", subscription.privateKey)
                    .put("token", subscription.token)
                    .put("origin", subscription.origin)
                    .toString().getBytes(StandardCharsets.UTF_8));
            file.finishWrite(out);
        } catch (IOException | JSONException error) {
            file.failWrite(out);
            throw new IOException(error);
        }
    }

    static synchronized void forget(Context context) {
        file(context).delete();
    }

    // ---- Opening a message (RFC 8291, and RFC 8188 for how it is packed) -----------------------

    /** What the server wrote in `body`. Throws for one that was not closed for this phone. */
    byte[] open(byte[] body) throws GeneralSecurityException {
        ByteBuffer packed = ByteBuffer.wrap(body);
        byte[] salt = taken(packed, SALT_BYTES);
        packed.getInt(); // The size of a part. A push message is only one.
        byte[] senderKey = taken(packed, packed.get() & 0xff);
        byte[] closed = taken(packed, packed.remaining());

        KeyFactory keys = KeyFactory.getInstance("EC");
        KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
        agreement.init(keys.generatePrivate(new PKCS8EncodedKeySpec(bytes(privateKey))));
        agreement.doPhase(keys.generatePublic(new X509EncodedKeySpec(joined(BEFORE_KEY, senderKey))), true);

        byte[] shared = signed(bytes(secret), agreement.generateSecret());
        byte[] both = signed(shared, joined(ascii("WebPush: info\0"), bytes(publicKey), senderKey, new byte[] {1}));
        byte[] root = signed(salt, both);
        byte[] key = Arrays.copyOf(signed(root, ascii("Content-Encoding: aes128gcm\0\1")), 16);
        byte[] nonce = Arrays.copyOf(signed(root, ascii("Content-Encoding: nonce\0\1")), 12);

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        byte[] open = cipher.doFinal(closed);
        // After the message comes a 2, then as many zeros as the server liked, to hide its length.
        int end = open.length - 1;
        while (end >= 0 && open[end] == 0) {
            end--;
        }
        if (end < 0 || open[end] != 2) {
            throw new GeneralSecurityException("the message has no end.");
        }
        return Arrays.copyOf(open, end);
    }

    private static byte[] taken(ByteBuffer from, int count) throws GeneralSecurityException {
        if (count > from.remaining()) {
            throw new GeneralSecurityException("the message is cut short.");
        }
        byte[] taken = new byte[count];
        from.get(taken);
        return taken;
    }

    private static byte[] signed(byte[] key, byte[] text) throws GeneralSecurityException {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key, "HmacSHA256"));
        return mac.doFinal(text);
    }

    private static byte[] joined(byte[]... parts) {
        ByteArrayOutputStream all = new ByteArrayOutputStream();
        for (byte[] part : parts) {
            all.write(part, 0, part.length);
        }
        return all.toByteArray();
    }

    private static byte[] ascii(String text) {
        return text.getBytes(StandardCharsets.US_ASCII);
    }

    /** Bytes as the web writes them in a URL, and back. */
    private static String text(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static byte[] bytes(String text) {
        return Base64.getUrlDecoder().decode(text);
    }
}
