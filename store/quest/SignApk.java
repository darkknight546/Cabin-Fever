// Signs the unsigned Quest app that .github/workflows/quest-apk.yml builds, then checks the signature.
//
//   KEYSTORE_PASSWORD=... java -cp apksig-2.3.0.jar store/quest/SignApk.java \
//       app-unsigned.apk cabin-fever-quest-v1.apk cabin-fever-release.keystore cabinfever
//
// Uses apksig, Google's APK signing library, from Maven Central
// (https://repo1.maven.org/maven2/com/android/tools/build/apksig/2.3.0/apksig-2.3.0.jar, SHA-1
// 6ef7a58375aa68fb492b58edd97607bee8ee5c5c). It signs with APK signature schemes v1 and v2; Meta
// requires v2. Keeps the zip alignment the build made. Needs Java 11 or newer (runs this file directly).
// On a computer with Bubblewrap set up, store/quest/build-apk.mjs builds and signs in one step instead.
import com.android.apksig.ApkSigner;
import com.android.apksig.ApkVerifier;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.List;

public class SignApk {
  public static void main(String[] args) throws Exception {
    if (args.length != 4) {
      System.err.println("usage: KEYSTORE_PASSWORD=... java -cp apksig.jar SignApk.java <unsigned.apk> <signed.apk> <keystore> <alias>");
      System.exit(2);
    }
    String password = System.getenv("KEYSTORE_PASSWORD");
    if (password == null || password.isEmpty()) throw new IllegalStateException("Set KEYSTORE_PASSWORD");
    File in = new File(args[0]), out = new File(args[1]);

    KeyStore keyStore = KeyStore.getInstance("PKCS12");
    try (InputStream stream = new FileInputStream(args[2])) {
      keyStore.load(stream, password.toCharArray());
    }
    PrivateKey key = (PrivateKey) keyStore.getKey(args[3], password.toCharArray());
    X509Certificate cert = (X509Certificate) keyStore.getCertificate(args[3]);
    if (key == null || cert == null) throw new IllegalStateException("No key named " + args[3] + " in " + args[2]);

    ApkSigner.SignerConfig signer = new ApkSigner.SignerConfig.Builder("CABINFEV", key, List.of(cert)).build();
    new ApkSigner.Builder(List.of(signer))
        .setInputApk(in)
        .setOutputApk(out)
        .setMinSdkVersion(32)
        .setV1SigningEnabled(true)
        .setV2SigningEnabled(true)
        .setCreatedBy("Cabin Fever store/quest/SignApk.java")
        .build()
        .sign();

    ApkVerifier.Result result = new ApkVerifier.Builder(out).setMinCheckedPlatformVersion(32).build().verify();
    for (Object issue : result.getErrors()) System.err.println("error: " + issue);
    for (Object issue : result.getWarnings()) System.err.println("warning: " + issue);
    if (!result.isVerified() || !result.isVerifiedUsingV2Scheme()) {
      throw new IllegalStateException("The signed APK did not verify with signature scheme v2");
    }
    byte[] digest = MessageDigest.getInstance("SHA-256").digest(result.getSignerCertificates().get(0).getEncoded());
    StringBuilder hex = new StringBuilder();
    for (byte b : digest) hex.append(hex.length() == 0 ? "" : ":").append(String.format("%02X", b));
    System.out.println("Signed and verified (v1: " + result.isVerifiedUsingV1Scheme() + ", v2: "
        + result.isVerifiedUsingV2Scheme() + "): " + out);
    System.out.println("Certificate SHA-256: " + hex + " (must match .well-known/assetlinks.json)");
  }
}
