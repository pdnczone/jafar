<div align="center" dir="rtl">

<img src="assets/brand/jafar-icon.svg" alt="جعفر" width="112">

# جعفر

**SNIای رو پیدا می‌کنه که از فیلتر رد می‌شه. زنده تست می‌شه، از سرورهای خودت در ایران، از پشت فیلتر، تا سرورهای خارجت.**

</div>

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh)
```

<div align="center" dir="rtl">

[نصب](#نصب) · [روش کار](#روش-کار) · [امکانات](#امکانات) · [خط فرمان](#خط-فرمان) · [English](README.md)

<img src="docs/img/home.png" alt="صفحهٔ اصلی جعفر" width="100%">

</div>

---

<div dir="rtl">

## چرا جعفر

- **همون‌جا تست می‌شه که مهمه.** لیست‌های «SNI خوب» چند روزه کهنه می‌شن و هیچ‌وقت روی شبکهٔ تو تست نشدن. جعفر از سرورهای ایران خودت و اینترنت خودت، تا سرورهای خارج خودت تست می‌کنه.
- **همون ClientHelloای که کاربرهات می‌فرستن.** تست مسیر REALITY با اثر انگشت واقعی Chrome (uTLS) انجام می‌شه، پس فیلتر دقیقاً همون چیزی رو می‌بینه که از `fp=chrome` می‌بینه.
- **یه جواب، نه یه جدول.** هر SNI یه نمره از A تا F و یه دلیل یک‌خطی می‌گیره. بهترینش رو به شکل SNI، `realitySettings` یا inbound کامل کپی کن.
- **با پنلت جوره.** به [هاشم](https://github.com/pdnczone/hashem-panel) وصل می‌شه و داخل NX Panel اجرا می‌شه، سرورها و تونل‌هات رو نشون می‌ده، و می‌تونه SNI جدید رو روی تونل اعمال کنه و اگه تونل بالا نیومد، خودش برگردونه.

## روش کار

1. **سرورهات رو اضافه کن.** سرور ایران، سرور خارج، یا هر دو. کامپیوتر خودت هم یه نقطهٔ تست داخل ایران حساب می‌شه.
2. **اسکن کن.** جعفر برای هر SNI این‌ها رو چک می‌کنه: TLS 1.3، X25519، h2، گواهی معتبر و نبود ریدایرکت. بعد handshakeهای واقعی REALITY از ایران به سرور خارجت می‌فرسته و ریست، قطعی و کندی رو می‌بینه.
3. **انتخاب کن و کپی کن.** بهترین‌ها اول میان، در سه گروه: «اینا رو استفاده کن»، «شاید» و «استفاده نکن».

## نصب

### سرور لینوکس (پنل وب)

روی سرور ایران با کاربر root اجرا کن:

</div>

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/pdnczone/jafar/main/install.sh)
```

<div dir="rtl">

جعفر به‌عنوان سرویس روی یه پورت تصادفی نصب می‌شه و آخر کار آدرس، نام کاربری و رمز رو چاپ می‌کنه:

</div>

```text
Jafar is running.
URL:      https://<server-ip>:<port>/<path>/
Username: <user>
Password: <password>
```

<div dir="rtl">

| گزینه | کارش |
| --- | --- |
| `--port N` · `--path P` · `--user U` | خودت انتخاب کن، به‌جای تصادفی |
| `--domain example.com` | گواهی Let's Encrypt |
| `--binary-file FILE` | نصب آفلاین، وقتی GitHub کند یا فیلتره |
| `--uninstall [--purge]` | حذف جعفر، در صورت نیاز همراه داده‌ها |

اجرای دوبارهٔ همین دستور، جعفر رو به‌روز می‌کنه و داده‌هات می‌مونه.

### برنامهٔ دسکتاپ

از [Releases](https://github.com/pdnczone/jafar/releases/latest) دانلود کن:

| سیستم | فایل |
| --- | --- |
| macOS (Apple Silicon · Intel) | `.dmg` |
| Windows (x64) | `.exe` یا `.msi` |
| Linux (x64) | `.AppImage` یا `.deb` |

نسخه‌ها هنوز امضا نشدن. روی مک اگه پیام *«Jafar is damaged and can't be opened»* دیدی، یک بار این رو اجرا کن:

</div>

```bash
xattr -dr com.apple.quarantine /Applications/Jafar.app
```

<div dir="rtl">

روی ویندوز **More info ← Run anyway** رو بزن.

### با هاشم

توی جعفر (دسکتاپ یا پنل وب لینوکس) صفحه **هاشم** رو باز کن و با آدرس، نام کاربری و رمز پنل هاشمت وارد شو. رمز ذخیره نمی‌شه و چیزی روی هاشم نصب نمی‌شه. تونل‌های REALITY و سرورهات رو می‌بینی و می‌تونی SNI تونل رو روی هر دو سرور عوض کنی؛ اگه تونل بالا نیومد، SNI قبلی برمی‌گرده. تغییر تونل Xray لایسنس Pro هاشم می‌خواد.

### داخل هاشم ۳.۴ تا ۳.۵.۰

در منوی هاشم **Jafar** رو باز کن و **Install** رو بزن. این روش فقط توی هاشم ۳.۴ تا ۳.۵.۰ هست؛ نسخه‌های بعدی جعفر رو داخل خودشون ندارن.

## امکانات

- **نقشهٔ شبکه:** کامپیوترت و سرورهای ایران، فیلتر، سرورهای خارج و سایت SNI، که همهٔ جفت سرورها رو حین اسکن زنده نشون می‌ده.
- **چند سرور:** هر تعداد سرور ایران و خارج رو با هم تست کن و ببین برای هر SNI کدوم جفت‌ها رد می‌شن.
- **تست مسیر REALITY:** با یه پاسخ‌دهندهٔ موقت روی سرور خارج، یا inbound فعلی Xray روی پورت 443.
- **نمره با دلیل:** وزن‌های قابل تنظیم، و نمای Advanced با همهٔ مقدارهای اندازه‌گیری‌شده.
- **تاریخچه:** اسکن زمان‌بندی‌شده، و اینکه از اسکن قبلی چی عوض شده.
- **امن از اول:** کلید سرورها در اولین اتصال تأیید می‌شه (TOFU)، رمزها در keychain سیستم نگه داشته می‌شن، و دیتابیس ASN آفلاینه، پس چیزی به سرویس‌های بیرونی نشت نمی‌کنه.
- **فارسی و انگلیسی**، تم روشن و تیره.

## خط فرمان

روی سرور لینوکس:

</div>

```text
jafar status            Service state and version
jafar url               Print the panel address again
jafar reset-password    Set a new password
jafar set port|path|user
jafar update            Update to the latest release
jafar logs              Follow the service log
jafar uninstall         Remove Jafar
```

<div dir="rtl">

## پیش‌نیازها

- **سرور لینوکس:** Ubuntu 20.04 به بالا، Debian 11 به بالا یا خانوادهٔ RHEL، با `amd64` یا `arm64` و دسترسی root.
- **دسکتاپ:** macOS 11 به بالا، Windows 10 به بالا، یا یه لینوکس ۶۴ بیتی جدید.
- **برای تست مسیر REALITY:** یه سرور خارج که با SSH بهش دسترسی داری.

## مجوز

جعفر ساختهٔ **[pdnczone](https://github.com/pdnczone)** است. © pdnczone، همهٔ حقوق محفوظ است ([LICENSE](LICENSE)). نصب و استفاده از نسخه‌های رسمی آزاد است؛ کپی، تغییر یا انتشار دوبارهٔ کد بدون اجازهٔ سازنده مجاز نیست.

</div>

---

<div align="center">

<img src="assets/brand/jafar-icon.svg" alt="" width="22"> &nbsp;**DNC made this**

</div>
