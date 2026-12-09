# Sid Apps — SidTech App Store

Play Store जैसा ऐप स्टोर, जो पूरी तरह GitHub पर चलता है (GitHub Pages + GitHub Actions)।

- **स्टोर:** https://sidtech366.github.io/apps/
- **एडमिन:** https://sidtech366.github.io/apps/admin.html

## ऐप स्टोर में कैसे आते हैं

1. **अपने-आप (GitHub से):** इस रेपो के किसी भी **Release** में `.apk` फ़ाइल डालते ही वो ऐप स्टोर में आ जाता है।
   - ऐप की पहचान APK फ़ाइल के नाम से होती है: `SidKid-v1.2.apk`, `sidkid-release.apk` → एक ही ऐप **SidKid**।
   - नया version डालने पर पुराना अपने-आप बदल जाता है।
   - APK के अंदर से असली नाम, icon, package और version अपने-आप निकाला जाता है।
   - Settings में ON हो तो `sidtech366` की बाकी public repos के Releases वाले APK भी आते हैं।
   - हर 30 मिनट में स्कैन होता है; एडमिन पैनल में "अभी स्कैन करें" से तुरंत।
2. **लिंक से:** एडमिन पैनल → "ऐप जोड़ें" → कहीं का भी APK डाउनलोड लिंक (GitHub, Google Drive, वेबसाइट)।

## एडमिन

- डिफ़ॉल्ट लॉगिन: `admin` / `SidApps@123` — **पहली बार में ही बदल दें** (Settings → एडमिन लॉगिन बदलें)।
- सेव करने के लिए एक बार GitHub fine-grained token चाहिए (Contents + Actions: Read and write, सिर्फ़ इस रेपो के लिए)। Token सिर्फ़ आपके ब्राउज़र में रहता है।
- हर ऐप को ON/OFF (दिखाएँ/छुपाएँ), नाम, icon, category, विवरण, screenshots, Featured बैनर बदल सकते हैं।

## फ़ाइलें

| फ़ाइल | काम |
|---|---|
| `index.html`, `assets/store.js` | स्टोर |
| `admin.html`, `assets/admin.js` | एडमिन पैनल |
| `data/config.json` | एडमिन की सेटिंग (कौन सा ऐप दिखे/छुपे, लिंक वाले ऐप) |
| `data/catalog.json`, `icons/` | GitHub से अपने-आप बनते हैं — हाथ से न बदलें |
| `scripts/sync.mjs`, `.github/workflows/sync-apps.yml` | APK स्कैन + स्टोर deploy |

## Sid Apps Android ऐप

`android/` फ़ोल्डर में स्टोर का Android ऐप है (पैकेज `com.sidtech366.sidapps`)।
`android/` में बदलाव push होते ही GitHub Actions नया APK बनाकर Release (`sidapps-v1.0.N`) में डालता है, और वो अपने-आप स्टोर में आ जाता है।
Signing का password repo secret `SIDAPPS_KEYSTORE_PASSWORD` में रहता है (कोड में नहीं)।
