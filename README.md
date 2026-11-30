<p align="center">
  <img src="media/orhun-icon.png" alt="Orhun Logo" width="128" />
</p>

# Orhun — Forgejo Extension for VSCodium & VS Code

[Türkçe](#türkçe) | [English](#english)

---

## Türkçe

**Orhun**, VSCodium ve VS Code üzerinden **Forgejo** sunucularındaki (`https://git.globipedi.com`) depoları yönetmek, mevcut yerel projeleri tek adımla sunucuya yayınlamak, dallar ve canlı dosyalar üzerinde çalışmak, Pull Request (PR) açıp incelemek/birleştirmek ve commit geçmişini takip etmek için geliştirilmiş bir eklentidir.

### Ne Yapar?

Tarayıcıda sekme gezmeden ve terminalde sürekli komut tekrarlamadan, günlük Git ve Forgejo iş akışlarını doğrudan editör kenar çubuğundan yürütmeni sağlar:

- **Depo Yayınlama ve Odaklanma:** Bilgisayarındaki bir klasörü doğrudan Forgejo'da yeni depoya dönüştürür, depoları listeler ve tek bir repoya odaklanmanı (pin) sağlar.
- **Dallar ve Canlı Dosyalar:** Yeni dal oluşturmana, uzak/canlı dosyaları açıp düzenlemene ve kaydettiğinde değişiklikleri göndermene olanak tanır.
- **Pull Request ve Diff:** Eklenti içinden PR oluşturmanı, dosya değişikliklerini yan yana (side-by-side) diff ekranında incelemeni ve PR'ları birleştirmeni (merge) sağlar.
- **Commit Geçmişi:** Son commit'leri listeler ve önceki commit ile arasındaki farkları doğrudan editörde gösterir.
- **Çoklu Kimlik Doğrulama ve Dil Desteği:** Personal Access Token (`gto_...`) veya OAuth2 tarayıcı akışı ile giriş yapmanı sağlar; arayüz için Türkçe (`package.nls.tr.json`) ve İngilizce (`package.nls.json`) destekler.

### Ayarlar

Ayarları VSCodium / VS Code içinde **Ayarlar (`Ctrl + ,`)** menüsünden `orhun` aratarak veya `settings.json` üzerinden yapılandırabilirsin:

- `orhun.serverUrl`: Bağlanılacak Forgejo sunucu adresi (örnek: `https://git.globipedi.com`).
- `orhun.oauthClientId`: Tarayıcı OAuth2 girişi kullanılacaksa Forgejo OAuth2 uygulamasının İstemci Kimliği (Client ID).
- `orhun.oauthClientSecret`: OAuth2 uygulaması **Güvenli İstemci (Confidential Client)** olarak ayarlandıysa gizli anahtar (opsiyonel / uygulama ayarına bağlı).

### Nasıl Kullanılır?

1. **Kurulum:** `orhun-0.8.3.vsix` dosyasını VSCodium veya VS Code içinde **Eklentiler (`Ctrl + Shift + X`) -> `...` -> `Install from VSIX...`** adımıyla kur.
2. **Giriş Yapma:** Komut paletini (`Ctrl + Shift + P`) aç ve **Orhun: Token ile Giriş Yap** komutunu çalıştırıp Forgejo hesabından aldığın `repository` (Read and Write) yetkili Access Token'ı yapıştır (veya **Orhun: Tarayıcı ile Giriş Yap** seçeneğini kullan).
3. **Klasör Yayınlama:** Yayınlamak istediğin klasörü editörde aç, sol **Orhun** panelinde **Mevcut Klasörü Sunucuya Yayınla** butonuna tıkla, depo adını ve görünürlüğünü seç.
4. **Dal, PR, Diff ve Commit:** Paneldeki **Dallar ve Canlı Dosyalar** bölümünden dal açıp dosya düzenleyerek kaydet; **Pull Request'ler** bölümünden PR aç, diff'e bak ve merge et; **Son Commit'ler** altından geçmiş farklarını incele.

---

## English

**Orhun** is a VSCodium and VS Code extension for managing **Forgejo** repositories (`https://git.globipedi.com`), publishing local folders directly to Forgejo, working with branches and live files, creating/reviewing/merging Pull Requests (PRs), and inspecting commit history.

### What It Does

Orhun brings everyday Forgejo workflows into the editor sidebar so you can manage repositories without switching back and forth to the browser:

- **Repository Publishing & Pinning:** Publishes a local workspace folder to a new Forgejo repository, lists repositories, and lets you pin/focus on a single repository.
- **Branches & Live Files:** Lets you create branches, open and edit remote/live files, and push updates on save.
- **Pull Requests & Diffs:** Enables creating PRs, inspecting side-by-side diffs, and merging pull requests inside the editor.
- **Commit History:** Lists recent commits and displays diffs against previous commits.
- **Auth & Localization:** Supports Personal Access Token (`gto_...`) and OAuth2 browser sign-in, with English (`package.nls.json`) and Turkish (`package.nls.tr.json`) localization.

### Settings

Configure Orhun via **Settings (`Ctrl + ,`)** by searching for `orhun`, or edit `settings.json`:

- `orhun.serverUrl`: Your Forgejo instance URL (for example, `https://git.globipedi.com`).
- `orhun.oauthClientId`: OAuth2 Application Client ID when using browser sign-in.
- `orhun.oauthClientSecret`: OAuth2 Application Client Secret if configured as a confidential client.

### How to Use

1. **Install:** Open **Extensions (`Ctrl + Shift + X`) -> `...` -> `Install from VSIX...`** in VSCodium or VS Code and select `orhun-0.8.3.vsix`.
2. **Sign In:** Open the Command Palette (`Ctrl + Shift + P`), run **Orhun: Token ile Giriş Yap** (or browser OAuth2 sign-in), and provide a Forgejo Access Token with `repository` scope.
3. **Publish a Folder:** Open your project folder in the editor, click **Publish Current Folder to Server** in the **Orhun** view, confirm the repository name, and choose visibility.
4. **Branches, PRs, Diffs & Commits:** Create branches and edit live files under **Branches & Live Files**, open/review/merge PRs under **Pull Requests**, and inspect commit diffs under **Recent Commits**.
