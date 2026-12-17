# NFC 獨立備援隔離測試

版本 `nfc-independent-test-20261217-1`。前端與身分驗證使用瀏覽器及自己的員工憑證，伺服器不呼叫 LINE 或 GPS。

## 使用與驗證範圍

目前僅允許 `TEST001`、`TEST_CO` 與獨立的 `YC_NFC_INDEPENDENT_TEST_20261217` 資料檔。程式拒絕使用正式員工編號或其他名稱的資料檔。

- 管理者產生有效 10 分鐘的一次性設定碼。
- 手機建立 256 位元 HMAC 金鑰，以不可匯出的 Web Crypto 金鑰保存在 IndexedDB。這是瀏覽器憑證，不能視為不可移轉的硬體身分。
- 後端驗證每個操作的簽章、伺服器時間與手機有效狀態。憑證有效 30 天，管理者可撤銷。
- 管理金鑰及卡片金鑰只放在 Apps Script 私有屬性，員工憑證只保存在私有測試流水。公開儲存庫不得保存實際管理、員工或卡片金鑰。
- 卡片採 NTAG424 DNA 加密 PICCData，`SDMMACInputOffset == SDMMACOffset`。前端網址片段 `#t=T01&e=<32hex>&c=<16hex>` 保留感應參數，開啟時從網址移除。
- 開啟網頁不建立打卡。使用者確認感應後，後端實際解密 PICCData 並驗證 CMAC，將計數器綁到本人及兩分鐘有效的感應憑證。
- 感應憑證由同一把伺服器鎖保護。每次打卡僅追加一筆完整流水，計數器消耗、感應綁定與已保存結果均可從流水還原。打卡結果未知時查詢原單，再以相同請求編號重試。
- 上班、下班、中途離開、中途返回支援當日順序與班別。80 組規則對照使用第 33 版原始 `V2StaffClock` 純函式，含缺上班卡申請例外。

正式系統的共同鎖、來源欄位、維護與匯出相容性尚待後續整合。隔離測試可混用合成 GPS／NFC 紀錄，尚未與正式 LINE 資料共同寫入。

## 執行測試與打包

```bash
node --test tests/*.test.cjs
node build.cjs
```

`NfcIndependentTest.gs` 是完整 Apps Script 測試專案程式。部署於新的專案，不覆蓋員工第 33 版。

初始設定由管理者在前端產生管理金鑰，設定為 Apps Script 屬性 `NFC_ADMIN_KEY`，再由擁有者執行 `nfcInitializeTest` 建立私有測試資料檔。`NFC_TEST_TAGS` 設定每個測試標籤的 `uid`、`metaKey`、`readKey`、`siteId`、`siteName`、`enabled` 與 `profile=PICC_ENCRYPTED_EMPTY_MAC`。實際設定需和卡片的 SDM 方案與偏移量一致。

前端 `config.js` 設定該專案的 `/exec` 網址。Apps Script 橋接頁嚴格檢查來源 `https://line-punch.github.io` 與每次隨機通道。所有員工與管理者操作仍須通過 HMAC 驗證。

## 已確認與待驗證

24 組 Node 測試通過，含 NIST CMAC 向量、NXP 官方 SUN 範例、100 組隨機 AES／OpenSSL 對照、80 組現行打卡規則對照、瀏覽器 Web Crypto 不可匯出金鑰及簽章相容、Apps Script 儲存適配器鎖定／讀回／寫後斷線、傳輸欄位排序變更，以及重複、冒用、撤銷、逾時和跨日。另含沿用舊頁面的新感應，以及待查原單期間讀到新卡片的 UI 回歸。

桌面 Chrome 瀏覽器連線、一次性發碼、登記與 IndexedDB 憑證保存、重新開頁自動辨識、感應驗證、按鈕送件與保存回覆已實測通過。iPhone 登記保存、實體卡片安全設定及真實感應尚需實測。官方樣本只證明演算法，不能視為實體卡片測試。

已建立 Apps Script 專案 `YC_NFC_INDEPENDENT_TEST_20261217`，指令碼 ID `17N_UANSC_URfkOe0GW85Kxk7kwdYopjRrzV4YKuvLjTKcNcfFjJ46TCf`。Google 授權與測試資料檔初始化已完成。使用者明確同意後，已開放所有人存取，無 Cookie 的獨立 HTTP GET 回傳 200，未要求 Google 登入。第 2 版另提供僅驗證過的 Google 擁有者可以使用的發碼功能，匿名或其他 Google 帳號會遭拒絕。員工日常操作使用獨立手機憑證。已保留公開 NXP 官方樣本。第 4 版另保存第一張實體卡的私人驗證參數，實體卡片本身尚未改寫。

測試後端目前為第 4 版（2026/12/17 17:17 台灣），前端資源版本 `20261217-4`。實測發現 google.script.run 的物件欄位排序會造成舊簽章失敗，因此瀏覽器與後端現在共用 `protocol.js` 的遞迴排序格式，並已在實際橋接傳輸通過。請將同版前端和後端一起更新。舊流水及手機憑證保留。

2026/12/17 16:48:27（台灣）瀏覽器保存一筆 TEST001「中途離開」測試打卡，畫面明確回覆保存時間，並可重新開頁辨識同一員工。此測試使用軟體產生的 NXP 樣本卡計數器 62，實體晶片測試仍為未完成。網址片段已確認移除，瀏覽器只保留頁面路徑。TEST001 目前有早先軟體測試上班與本筆中途離開，後續試走需依當天狀態使用返回。

`nfcSmokeTestOwner` 僅供擁有者在編輯器執行一次雲端核對。使用官方樣本驗證、測試員工及私有測試流水，結束時撤銷測試手機。保留保存結果供重複執行查閱，不重複寫入。

2026/12/17 16:27（台灣）已在 Apps Script 真實執行環境通過 9 個核對步驟：設定碼建立、手機登記、獨立身分查詢、NXP 官方加密樣本驗證、私有試算表保存、原單查回、同單重試、撤銷測試手機與撤銷後拒絕。測試手機已撤銷，僅在獨立測試流水保存一筆上班紀錄。實體卡片尚未測試。部署中的第 1 版與編輯器的業務服務邏輯相同，新增的 owner smoke 函式只存在編輯器供檢查。

NTAG424 DNA 的動態回應能拒絕已使用值。有效但尚未使用的網址仍有即時轉傳風險，短效且綁身分的憑證不能單獨保證員工本人當下在現場。

## 來源

- NXP AN12196 Rev 2.0，§3.3、§3.4.4.2.1。https://www.nxp.com/docs/en/application-note/AN12196.pdf
- SJCL AES 原始碼固定於 `35b0641709cbefccb0b58b39b2862152a4f4f428`，授權見 `server/vendor/LICENSE.txt`。https://github.com/bitwiseshiftleft/sjcl
- 打卡規則對照來源為 2026/12/16 保存的 `release.gs`，擷取不含員工或金鑰的 `V2StaffClock` 模組作測試基準。
- iPhone 實體設定工具待使用者安裝及核對。NFC Utils 的 App Store 資訊列為免費、支援 iPhone 內建 NFC、NTAG424 DNA 金鑰與 SDM。正式感應卡需使用獨立金鑰及加密 PICCData／空 MAC 輸入的相容設定，先讀卡後設定。https://apps.apple.com/tw/app/nfc-utils/id6808449018
- NFC Utils 自訂 SDM URL 範本與金鑰設定說明。https://nfcutils.nfcmint.com/guide/ntag-424/

## 第一張實體卡個人化

2026/12/17 iPhone NFC Utils 已讀到真正的 NTAG424 DNA、NXP 原廠驗證通過，UID 尾碼 23:90。卡內仍為舊 LIFF 人資查詢連結、SDM 關閉。尚未更改卡片內容或金鑰。

新增 `/exec?setup=card1` 管理者設定頁及 `nfcOwnerCard01`。公開頁面只有空白表單，伺服器在每次回覆金鑰前均核對已登入 Google 帳號與專案擁有者。使用私人管理金鑰的 HMAC PRF 產生三組不同 AES128 金鑰；先保存於私人指令碼屬性，再提供給管理者直接複製到 NFC Utils。重開頁面沿用相同資料，寫後中斷可回復，不會自動換卡片金鑰。頁面不含跨來源訊息通道，金鑰不放入網址、日誌、GitHub 或出勤流水。

CARD01 只對應這張實體卡：密鑰 1 為 CMAC/FileRead、密鑰 2 為 PICC/MetaRead、密鑰 0 為卡片管理；卡片須在確認目前金鑰後，由使用者依 1、2、0 順序實際改寫。更改後 App 的目前金鑰需與新值一致。SDM 使用加密 PICCData、CMAC、關閉加密文件資料及計數上限，自訂模板為 `https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/#t=CARD01&e={picc}&c={cmac}`，須核對空 MAC 輸入與偏移量。新增兩組測試核對擁有者限制、私人保存、重開一致、寫後中斷回復及設定衝突拒絕。

第 4 版已於 2026/12/17 17:17（台灣）成功部署。實際管理者瀏覽器已取回設定、顯示「設定已保存」，並確認基础网址複製按鈕可用；檢查時未讀出或輸出金鑰，完成後隱藏欄位。無 Cookie 的設定頁 GET 回傳 200，初始 HTML 不包含私密設定。匿名及其他帳號的金鑰回覆拒絕已由測試核對。iPhone 管理者取回、卡片金鑰改寫、SDM 套用與真實感應仍需使用者實測；不代表實體 NFC 打卡完成。正式員工系統未修改。

## iPhone 實體設定與登記進度（2026/12/17）

使用者已在實體卡依序改寫密鑰 1、2、0，再檢查五組均「已接受」。SDM 實體寫入成功，UID 0432223A9B2390，PICC 偏移 79、CMAC 偏移 114；文件設定 `4000E0C1FF214F0000720000720000` 顯示 PICC 使用密鑰 2、CMAC 使用 1、MAC 輸入起點與輸出偏移同為 114。iPhone 背景感應通知已從舊 LIFF 改為 GitHub Pages，點開可進入獨立 NFC 測試頁。這只確認卡片設定與開頁，尚未完成實體密碼驗證或正式出勤整合。

iPhone Safari 已能在直接開啟的卡片設定頁取回私人設定，但在 GitHub 頁的跨來源橋接中發碼回覆 OWNER_REQUIRED。新增卡片設定頁的「產生手機設定碼／複製手機設定碼」按鈕，沿用原有擁有者身分限制與一次性 10 分鐘發碼，讓管理者直接複製再到員工頁登記。沒有降低身分檢查，也不需改 Safari 隱私設定。中斷重試保留請求編號；另以 HtmlOutput.addMetaTag 設定手機 viewport。此直接發碼頁已通過新增 UI 測試，部署與手機實測待核對。
