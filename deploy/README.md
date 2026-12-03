# Bible On Air 部署說明（Docker）

整套服務由三個容器組成，只有 `web` 對外開放一個連接埠：

| 容器  | 映像檔                    | 說明                                                         |
| ----- | ------------------------- | ------------------------------------------------------------ |
| `db`  | `postgres:17-alpine`      | 資料庫，資料存在 volume `db-data`                            |
| `api` | `ghcr.io/elliemhwu/bible-on-air-api` | NestJS API；上傳的圖片存在 volume `uploads`                  |
| `web` | `ghcr.io/elliemhwu/bible-on-air-web` | Next.js 網站；`/api/*` 與 `/uploads/*` 由它轉給 `api` 容器 |

因為所有請求都經過 `web`，網站（以及 App 的 webview）只需要一個對外網址。HTTPS 請在前面加反向代理（Nginx、Caddy、Cloudflare Tunnel 等）處理。

## 版本流程

```
功能 branch → PR → 合進 main → GitHub Actions（.github/workflows/image.yml）build 映像檔，推到 ghcr.io
                                                  ↓
                           伺服器：deploy/update.sh（備份 → pull → 重啟）
```

- `main` 永遠是可以上線的版本；每次合進 `main`，兩個 repo 都會自動推出 `:latest` 與 `:sha-xxxxxxx` 映像檔。
- 要固定版本時，兩個 repo 打同一個 tag（例如 `v0.3.0`），伺服器 `.env` 的 `TAG` 改成 `v0.3.0`。
- 映像檔目前只 build x86（`linux/amd64`）。

## 需求

- Docker 與 Docker Compose v2
- 伺服器上只需要 `deploy/` 這個資料夾（compose 檔、`.env`、`update.sh`），映像檔從 ghcr.io 下載

## 第一次啟動

```bash
cd deploy
cp .env.example .env      # 填入 DB_PASSWORD、JWT_SECRET、ADMIN_EMAIL、ADMIN_PASSWORD；需要 HTTPS 時設 COMPOSE_FILE 與 SITE_HOST
docker compose pull
docker compose up -d
```

`.env` 的 `COMPOSE_FILE` 決定用哪些 compose 檔，多個用冒號隔開，例如 `docker-compose.yml:docker-compose.https.yml`。

啟動時 `api` 會自動：

1. 執行資料庫 migration（`src/database/migrations`）
2. 建立 publisher / publication / 文章模板
3. 若 `ADMIN_EMAIL`、`ADMIN_PASSWORD` 有值且帳號不存在，建立第一個管理者（super_admin + manager）

種子資料不建立任何測試帳號，只有上面這一個管理者；其他同工從「同工」頁邀請。

打開網站（沒有 HTTPS 時是 `http://<主機>:8080`），用管理者帳號登入 `/login`，再到 `/studio/sync`「從舊網站同步」把舊 Google Site 的內容匯入。

## 更新版本

```bash
cd deploy && ./update.sh
```

`update.sh` 會先把資料庫備份到 `deploy/backups/`（保留最新 10 份），再 `docker compose pull`、`up -d`。Migration 會在 `api` 啟動時自動執行。

出問題要退回上一版：把 `.env` 的 `TAG` 改成上一個版本（例如 `sha-1a2b3c4`），再執行一次 `./update.sh`。

## 自己 build（不經過 ghcr.io）

兩個 repo 放在同一層資料夾（`some-folder/bible-on-air-api`、`some-folder/bible-on-air-web`）時：

```bash
docker compose up -d --build
```

## 備份

```bash
# 資料庫
docker compose exec -T db pg_dump -U boa boa_db | gzip > boa-db-$(date +%F).sql.gz
# 圖片
docker run --rm -v bible-on-air_uploads:/data -v "$PWD":/backup alpine tar czf /backup/boa-uploads-$(date +%F).tar.gz -C /data .
```

## 從舊版資料庫升級

舊版開發資料庫（用 `synchronize` 建立、`articles.status` 欄位）可以直接接上：migration 會偵測已存在的資料表，並把 `status` 轉成 `submitted` / `reviewed` / `visible`，已發布的文章維持發布狀態。

## 注意事項

- `web` 的 `/api`、`/uploads` 轉發目標在 build 時決定（預設 `http://api:3001`，對應 compose 的服務名稱）。若改了服務名稱，build 時要帶 `--build-arg API_INTERNAL_URL=...`。
- API 的 Swagger 文件不對外開放；需要時可暫時把 `api` 的 `3001` 連接埠開出來，看 `/api/docs`。

## HTTPS 與免費 demo 主機（Oracle Cloud Always Free）

`docker-compose.https.yml` 在最前面加一個 Caddy，自動申請 Let's Encrypt 憑證，對外開 80、443。沒有自己的網域時，可以用 [sslip.io](https://sslip.io)：IP `140.238.1.2` 的主機名稱就是 `140-238-1-2.sslip.io`。

1. 在 Oracle Cloud 建一台 Ubuntu VM（Ampere A1，2 OCPU / 12 GB 以內是免費的），貼上 SSH 公鑰。
2. 在 VM 所在子網路的 Security List 新增 Ingress 規則：TCP 80、443，來源 `0.0.0.0/0`。
3. SSH 進去執行 `setup-ubuntu.sh`（安裝 Docker、打開主機防火牆的 80/443、加 swap、clone 兩個 repo）：

   ```bash
   curl -fsSL https://raw.githubusercontent.com/elliemhwu/bible-on-air-api/main/deploy/setup-ubuntu.sh | bash
   ```

4. 重新登入後：

   ```bash
   cd ~/boa/bible-on-air-api/deploy
   cp .env.example .env    # 填 DB_PASSWORD、JWT_SECRET、ADMIN_*，SITE_HOST 與 WEB_BASE_URL 用 sslip.io 的名稱
   # .env 加上 COMPOSE_FILE=docker-compose.yml:docker-compose.https.yml
   docker compose pull && docker compose up -d
   ```

目前的 demo 主機是 Oracle 的 `VM.Standard.E2.1.Micro`（x86、約 500 MB 記憶體、Oracle Linux 9）：Docker 用官方的 static binaries 安裝（`dnf` 在這麼小的機器上會卡住），`.env` 的 `COMPOSE_FILE` 另外加上 `docker-compose.small.yml`。
