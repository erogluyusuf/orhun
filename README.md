<p align="center">
  <img src="media/orhun-icon.png" alt="Orhun Logo" width="128" />
</p>

# Orhun — Globipedi Git Extension for VSCodium & VS Code

[Türkçe](#türkçe) | [English](#english)

Repository: `https://git.globipedi.com/erogluyusuf/orhun`

---

## Türkçe

**Orhun**, VSCodium ve VS Code üzerinden **Globipedi Git** (`https://git.globipedi.com`) depolarını yönetmek, mevcut yerel projeleri tek adımla sunucuya yayınlamak, dallar ve canlı dosyalar üzerinde çalışmak, Issue ve Pull Request (PR) açıp incelemek/birleştirmek, kod farklarını (diff) görmek ve CI/CD durumlarını izlemek için geliştirilmiş bir eklentidir.

### Özellikler

- **Depo Yönetimi ve Yayınlama:** Depoları listeler, arama yapar (`orhun.searchRepos`), yeni depo oluşturur, yerel klasörü tek adımla sunucuya yayınlar ve tek bir repoya odaklanmanı (`focusSingleRepo`) sağlar.
- **Dallar ve Canlı Dosya Düzenleme:** Yeni uzak dal açmanı, uzak dosyaları indirip düzenlemeni, kaydettiğinde (`Ctrl+S`) commit mesajıyla pushlamanı, yeni dosya/şablon (`.gitignore`, CI workflow) oluşturmanı ve uzak dosya silmeni sağlar.
- **Pull Request, Issue ve Diff:** Eklenti içinden Issue ve PR açmanı, PR'ları birleştirmeni (Merge / Squash / Rebase) veya kapatmanı ve yan yana diff incelemeni sağlar.
- **Commit Geçmişi, Snippet ve CI/CD:** Commit listesi ve dosya bazlı diff görünümü sunar, seçili kodu snippet olarak paylaşmanı sağlar ve arka planda bildirim/CI/CD yoklaması yapar.
- **Kimlik Doğrulama ve Çoklu Dil:** Personal Access Token veya OAuth2 tarayıcı girişi destekler; arayüz için Türkçe (`package.nls.tr.json`) ve İngilizce (`package.nls.json`) sunar.

### Ayarlar

VSCodium / VS Code içinde **Ayarlar (`Ctrl + ,`)** ekranında `orhun` aratarak yapılandırabileceğin ayarlar:

- `orhun.language`: Arayüz dili (`auto`, `tr`, `en`).
- `orhun.serverUrl`: Sunucu adresi (varsayılan: `https://git.globipedi.com`).
- `orhun.focusedRepo`: Yalnızca tek bir depoya odaklanmak için `kullanici/depo` adı.
- `orhun.oauthClientId` / `orhun.oauthClientSecret`: OAuth2 tarayıcı girişi için istemci kimliği ve varsa gizli anahtar.
- `orhun.defaultCloneDir`: Varsayılan klonlama dizini.
- `orhun.configureGitAuth`: `git push/pull` için yerel kimlik yardımcısını otomatik ayarlar (`true`/`false`).
- `orhun.askCommitMessageOnSave`: Uzak dosya kaydedildiğinde commit mesajı sorar (`true`/`false`).
- `orhun.pollIntervalSeconds`: Arka plan bildirim ve CI/CD kontrol aralığı (saniye; kapatmak için `0`).

### Nasıl Kullanılır?

1. **Kurulum:** `orhun-0.8.3.vsix` dosyasını VSCodium veya VS Code içinde **Extensions (`Ctrl + Shift + X`) -> `...` -> `Install from VSIX...`** adımıyla kur.
2. **Giriş Yapma:** Komut paletinden (`Ctrl + Shift + P`) **Orhun: Token ile Giriş Yap** veya **Orhun: Tarayıcı ile Giriş Yap** komutunu çalıştır.
3. **Klasör Yayınlama:** Proje klasörünü editörde aç ve sol **Orhun** panelinden **Mevcut Klasörü Sunucuya Yayınla** butonuna tıkla.
4. **Dal, PR, Diff ve Commit:** **Dallar ve Canlı Dosyalar**, **Pull Request'ler** ve **Son Commit'ler** altından tüm işlemleri editörden çıkmadan yürüt.

---

## English

**Orhun** is a VSCodium and VS Code extension for managing **Globipedi Git** (`https://git.globipedi.com`) repositories, publishing local folders to the server, working with branches and live remote files, creating Issues and Pull Requests (PRs), inspecting diffs, tracking commit history, and monitoring CI/CD status.

### Features

- **Repository Management & Publishing:** Lists and searches repositories (`orhun.searchRepos`), creates repositories, publishes a local workspace folder, and focuses on a single repository (`focusSingleRepo`).
- **Branches & Remote Live Editing:** Creates remote branches, opens and edits remote files, pushes on save (`Ctrl+S`) with a commit message, creates files/templates (`.gitignore`, CI workflow), and deletes remote files.
- **Pull Requests, Issues & Diffs:** Creates Issues and PRs, merges (Merge / Squash / Rebase) or closes PRs, and inspects file diffs.
- **Commit History, Snippets & CI/CD:** Lists commits and changed files for diff inspection, shares selected code as a snippet, and polls notifications/CI/CD status.
- **Authentication & Localization:** Supports Personal Access Token and OAuth2 browser login, with English (`package.nls.json`) and Turkish (`package.nls.tr.json`) localization.

### Settings

Available settings under **Settings (`Ctrl + ,`)** by searching for `orhun`:

- `orhun.language`: Interface language (`auto`, `tr`, `en`).
- `orhun.serverUrl`: Server URL (default: `https://git.globipedi.com`).
- `orhun.focusedRepo`: Single repository (`owner/repo`) to fetch exclusively.
- `orhun.oauthClientId` / `orhun.oauthClientSecret`: OAuth2 client ID and optional client secret for browser login.
- `orhun.defaultCloneDir`: Default local clone directory.
- `orhun.configureGitAuth`: Automatically configures Git credential helper for push/pull (`true`/`false`).
- `orhun.askCommitMessageOnSave`: Prompts for a commit message when saving a remote file (`true`/`false`).
- `orhun.pollIntervalSeconds`: Background polling interval in seconds for notifications and CI/CD status (`0` to disable).

### How to Use

1. **Install:** Open **Extensions (`Ctrl + Shift + X`) -> `...` -> `Install from VSIX...`** in VSCodium or VS Code and select `orhun-0.8.3.vsix`.
2. **Sign In:** Run **Orhun: Sign in with Token** or **Orhun: Sign in with Browser** from the Command Palette (`Ctrl + Shift + P`).
3. **Publish a Folder:** Open your workspace folder and run **Orhun: Publish Current Folder to Server** from the **Orhun** sidebar.
4. **Branches, PRs, Diffs & Commits:** Create branches, edit remote files, open/merge PRs, and inspect commit/PR diffs directly from the repository tree.
