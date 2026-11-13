# 核果賽車 Nuts Racing

核果資訊學苑高雄校 micro:bit 自走車班的 3D 網頁賽車遊戲。Three.js，高雄濃縮版賽道（85 大樓、愛河大橋、高雄港、駁二、巨蛋、美麗島站），可以用鍵盤玩，也可以把 micro:bit 用 USB 接上當體感方向盤。

- 線上玩：https://livejiaquan.github.io/nuts-racing/
- 鍵盤：方向鍵開車，Enter 開始
- micro:bit：先把 `microbit程式/方向盤.hex` 燒進板子（拖進 MICROBIT 磁碟），用 Chrome 或 Edge 開上面的網址，按「連接 micro:bit」選 mbed Serial Port。左右傾斜轉彎，B 油門、A 煞車。

細節看 `先看我_遊戲說明.md`。

Three.js（MIT）、OpenStreetMap 左營路網資料（© OpenStreetMap contributors，ODbL）、Kenney 的 City Kit 與 Car Kit 3D 模型（CC0，www.kenney.nl）。

## 多人連線

多人版要使用老師部署的 **Cloudflare 網址**（原本的 GitHub Pages 仍可玩單人版）。最多 8 人，鍵盤和 micro:bit 都能開車。

1. 按「多人連線」，填暱稱、選角色與車款，再按「建立房間」。
2. 複製分享連結給朋友，或請朋友填 4 碼房號。連結中的 `?room=CODE` 會直接打開加入畫面。
3. 每個人按「準備好了」，房主按「開始比賽」。一個人也能試跑。房主旁會有 ★。
4. 一起倒數後跑 2 圈。先到終點的人等大家；第一人抵達後 60 秒結算，沒跑完會顯示「未完賽」。
5. 房主按「再來一場」回同一個房間，大家重新準備。按「離開房間」可回單人遊戲。房主斷線會由下一位接手。

短暫斷線會自動重連，等待時間從 0.5 秒增加至最多 10 秒；同一分頁保留玩家身分。比賽中才加入的朋友留在房間等下一場。房間建立 24 小時後到期。

多人模式沒有 AI 對手，遠端車輛不互撞。自己的核果、漂移、加速板與道具照常生效；香蕉、飛彈、閃電改成自己的小加速。自訂上傳角色只留在單人版，多人選內建角色。連線比賽持續計時，不能暫停。

### 本機開發與測試

需要 Node.js 22 或更新版本，無須打包前端：

```sh
npm i
npm run dev
# 開啟 http://localhost:8787
npm test
npm run test:e2e
npx wrangler deploy --dry-run
```

`npm test` 自動啟動本機 Wrangler（127.0.0.1:8790），結束後關閉；測試包括兩人協定、斷線重連、房主移交、8 人限制、資料驗證、每秒 30 則上限、休眠重建，以及真的等待 60 秒驗證未完賽鬧鐘。已有伺服器時可指定 `TEST_BASE_URL=http://127.0.0.1:8787 npm test`。

Playwright 使用 `~/.cache/ms-playwright` 中已安裝的 Chromium，也可設 `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chrome`；若未安裝，先執行 `npx playwright install chromium`。測試使用 SwiftShader、兩個獨立瀏覽器環境，檢查倒數、遠端車與排名、重連、結算、再戰和單人／車庫／micro:bit 設定。測試產物放在系統暫存目錄 `nuts-racing-playwright`，避免根目錄靜態資產監看誤觸重載。只有網址包含 `?mpTest=1` 時才開放 `window.__mp` 測試介面。

### 部署到 Cloudflare 免費方案

```sh
npm i
npx wrangler login
npm run deploy
```

完成後分享輸出的 `https://nuts-racing.<你的帳號>.workers.dev`。可在 Cloudflare 控制台 → Workers & Pages → nuts-racing → Settings → Domains & Routes 綁定自己的網域。這個專案同一個 Worker 提供靜態檔案、`/api/*` 和 `/ws/*`；只有 API／WebSocket 路徑設定 `run_worker_first`。`.assetsignore` 排除原始後端、測試、套件、Git、說明與 micro:bit 燒錄檔等非遊戲資產。

`RaceRoom` 一房一個 Durable Object，以 `new_sqlite_classes` 建立免費方案可用的 SQLite 儲存。WebSocket 用 Hibernation API，玩家資料與最新位置存在 socket attachments；只在建房、加入／離開、開賽、完賽／結算等生命週期寫入小份房間資料。沒有持續運作的 relay timer；第一位完賽後使用持久鬧鐘，休眠後也能結算。

### 免費額度估算與限制

每位玩家只在比賽時以最高約 12 Hz 傳位置；房間／結算時不傳位置，只在操作及每 20 秒校時時傳訊息。伺服器約每 80 ms 廣播一次全員最新狀態，遠端畫面約落後 100 ms 平滑內插，大幅瞬移會直接跳到新位置。

以 **8 人比賽 10 分鐘**估算：`8 × 12 × 600 = 57,600` 則上行位置訊息；以 Cloudflare WebSocket 上行 20:1 計價約 **2,880 次 DO 請求**，另加少量連線、準備、校時與鬧鐘。下行不計 DO 請求費。最保守假設整場都不能休眠，128 MB × 600 秒約 **75 GB-s**。相較 DO 免費每天 100,000 請求、13,000 GB-s，理論上約 34 場這種滿房比賽會先接近請求額度，仍需保留其他房間與操作的餘裕；這是估算，不是容量保證。DO SQLite 免費每天 500 萬列讀取、10 萬列寫入、總儲存 5 GB；attachments 不逐幀寫資料庫。[DO 官方額度與計費](https://developers.cloudflare.com/durable-objects/platform/pricing/)

Worker API／升級連線另占 Worker 免費每日請求額度；配對成功後的 WebSocket 訊息直接交由 DO 處理。靜態檔案請求免費且不限量；超過動態路由的免費額度會無法連線，須等額度重設。[靜態資產計費](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

本版由各玩家自己的電腦回報位置、進度與時間，適合同學同樂，沒有防作弊或跨玩家碰撞。網路延遲會影響看到的位置；離線玩家不保留名額，回來時若房間已滿就無法加入。房間代碼是分享用邀請，不是私人帳號或密碼。尚未進行實際帳號部署或實體 micro:bit 硬體測試。
