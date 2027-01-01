# 線上檢查表

純網頁（HTML + JavaScript），不需要安裝或編譯。
`js/config.js` 留空時是**示範模式**，填入 Supabase 資料後就是正式模式。

## 試用（示範模式）

直接用 Chrome 或 Edge 開啟 `index.html`，選一個示範帳號即可。

- 開兩個分頁、登入不同帳號，可以看到同一份表單即時同步。
- 「跳到隔天」可以測試每日／每週產生表單、逾期、照片過期。

## 正式上線

### 1. Supabase
1. 到 <https://supabase.com> 用 GitHub 登入，建立專案（區域建議 Singapore）。
2. 開啟 **SQL Editor**，貼上 `supabase/schema.sql` 全部內容並執行。
3. 按專案頁上方的 **Connect**，複製 **Project URL** 與 **publishable key**（`sb_publishable_` 開頭），
   填入 `js/config.js`。**不要**使用 secret key（`sb_secret_` 開頭）。

### 2. Google 登入
1. 到 <https://console.cloud.google.com> 建立專案，設定 OAuth 同意畫面（External）並發布。
2. 建立 OAuth 用戶端（Web application），Authorized redirect URI 填
   `https://<專案代碼>.supabase.co/auth/v1/callback`。
3. 在 Supabase **Authentication > Providers** 啟用 Google，填入 Client ID 與 Secret，並關閉 Email 登入。

### 3. GitHub Pages
1. 把這個資料夾推到 GitHub repository（免費帳號需為 public；程式碼會公開，資料不會）。
2. **Settings > Pages** 選擇從 `main` 分支的根目錄部署。
3. 在 Supabase **Authentication > URL Configuration**，把 Pages 網址填入 Site URL 與 Redirect URLs。

### 4. 第一位管理員
先用 Google 登入網站一次，再到 SQL Editor 執行：

```sql
update public.profiles set is_admin = true where email = '您的 Google 帳號';
```

重新整理網頁後就會出現「管理」。之後的管理員可以直接在畫面上設定。

## 檔案

| 檔案 | 用途 |
|---|---|
| `js/app.js` | 畫面與操作 |
| `js/store-demo.js` | 示範模式資料 |
| `js/store-supabase.js` | Supabase 連線 |
| `js/i18n.js` | 三種語言的文字 |
| `js/util.js` | 日期規則、照片壓縮 |
| `supabase/schema.sql` | 資料表、權限、排程 |
