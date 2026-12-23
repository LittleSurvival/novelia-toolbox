# NTR ToolBox Userscript

Novelia 的 GPT 與 Sakura 批次排隊工具，支援 `n.novelia.cc`、`books.fishhawk.top` 和 `books1.fishhawk.top`。[從 Greasy Fork 安裝](https://greasyfork.org/scripts/527754-ntr-toolbox)

## 批次排隊

選擇「常規」、「過期」或「重翻」，再按「排隊 GPT」或「排隊 Sakura」。工具列會記住翻譯模式，並顯示新增任務與跳過重複任務的數量。

| 頁面 | 排隊範圍 |
| --- | --- |
| 網路小說列表 | 目前篩選和頁碼下顯示的小說，每本一個任務 |
| 文庫列表 | 本頁文庫的全部日文卷，每卷一個任務 |
| 文庫詳情 | 本書全部日文卷，工具列位於插圖與卷冊操作區之間 |
| 我的收藏 | 目前收藏夾中符合篩選條件的小說，包含所有分頁 |

網路小說詳情使用網站原生的章節排隊操作。讀取收藏和文庫時會沿用網站目前的登入狀態。

網路小說列表與網路小說收藏夾可以開啟「瀏覽器爬蟲」，再按 GPT 或 Sakura 批次排隊。開關預設關閉，列表和收藏夾會共用同一個設定，重新整理後也會保留。任務由 Novelia 工作區使用原生瀏覽器爬蟲執行。

## 工作區

GPT 和 Sakura 的任務隊列標題旁會顯示已完成、翻譯中、失敗與總共的任務數。每個任務只計一次，正在處理章節時算翻譯中，停止處理後仍有錯誤章節則算失敗。等待中的任務只計入總共。

GPT 與 Sakura 的「自动重试」預設關閉，各自記住開關狀態。開關位於翻譯器標題列的「全部停止」與「添加」之間。開啟後，當目前工作區沒有處理中的任務，工具會按原生「重试失败」。重試間隔逐步增加至 60 秒，每次啟用最多 99 輪。按下「全部停止」會同步關閉自動重試。

## 本地開發

需要 Node.js 22.12 以上。

```sh
npm ci
npm run dev
npm test
npm run build
npm run format:check
```

開發服務提供本機 userscript 安裝入口。建置成品為 `dist/novelia-toolbox.user.js`，可用 `npm run preview` 預覽。發布步驟見[發布說明](docs/greasyfork-publishing.md)。
