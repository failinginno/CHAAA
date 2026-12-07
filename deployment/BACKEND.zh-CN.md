# ASTRAVA 后端运行与部署

## 已完成的后端能力

Node.js 24 单实例服务，统一提供网站、管理页面和 API。钱包签名登录、持仓快照分券、单次扣券、抽卡结果持久化、EIP-712 奖励凭证、单卡/批量主动领奖和五卡合成均已接通。管理员不再逐张登记奖励，签发者不需要交易 Gas。

金库地址：0x4c33d5d7750C9c0D9D071d45AE36979ef993A7d7。收税合约：0x892a0793aff480239bdddd95f4fa24a43e6b4666。CA：0x95f7AD321B5Fc0C927296cE01714e38fF5Bb7777。

新增持久化保护：签发凭证后，先生成加密 SQLite 在线快照再向用户开放订单。备份失败时保留 voucher_backing_up 状态，恢复后使用同一批凭证，不重复签发、扣券或重抽。合成结果和停服最终预算也先备份再返回。默认保留 24 份快照，并在服务运行期间每 15 分钟补充快照。

备份使用 AES-256-GCM、独立加密密钥、完整性校验和原子文件替换。恢复工具只写入新目录，校验部署身份和 SQLite 完整性，清除登录会话。备份不包含签发私钥；两种密钥必须分别保管，不能只保存备份文件而丢失密钥。

## 本地入口

- 网站模拟预览：http://127.0.0.1:4180/
- 后端及网站：http://127.0.0.1:4182/
- 同源后台：http://127.0.0.1:4182/admin
- 本机独立管理台兼容入口：http://127.0.0.1:4181/admin
- 存活检查：GET /healthz
- 依赖就绪检查：GET /readyz，未就绪返回 503

启动命令：npm start；npm run start:live；npm run start:admin。后端启动文件响应 SIGTERM/SIGINT，停止新请求后等待在途工作并尝试最终备份。不要同时启动两个实例读写同一数据库。

本地 .env 已配置独立备份密钥、备份目录和管理员公开地址；从未向网页返回私钥或备份密钥。真实入口两个开关继续为 false。

## Linux 容器部署包

提供 Dockerfile、.dockerignore、deployment/compose.yaml、deployment/Caddyfile 和 deployment/production.env.example。运行用户为非 root，SQLite 和加密备份使用独立命名卷，容器根目录只读。Caddy 提供同源 HTTPS 网站与后台。

在你选择的服务器上：

1. 解压源码包，安装 Docker Engine 与 Compose。
2. 复制 deployment/production.env.example 为 deployment/.env.production，填写真实域名和支持历史查询的生产 RPC。设置 DRAW_ORIGIN=https://你的域名，加入 ASTRAVA_DOMAIN=你的域名。两个上线开关保持 false。
3. 安全配置 deployment/secrets/issuer.key 和 deployment/secrets/backup.key。issuer 必须与已部署金库签发者相同；备份密钥应与迁入备份匹配。不要重新生成签发密钥，也不要把密钥发到聊天或 Git。使用文件挂载，避免把原始密钥写进镜像。Linux 文件所属 UID/GID 设为 1000:1000、权限 0400，让容器内 node 用户可读。
4. 迁入完整的最新账本与备份。生产环境默认拒绝自动创建空账本，防止把凭证负债重置为零。仅对确定从未签发任何凭证的首次部署，才临时设置 DRAW_ALLOW_NEW_LEDGER=true，初始化完成后立即改回 false。已有签发记录必须恢复账本，不能用这个开关绕过恢复。
5. 执行 `docker compose --env-file deployment/.env.production -f deployment/compose.yaml config` 检查，再执行同样参数的 `up -d --build`。域名 DNS 指向服务器并开放 80/443；后端 8080 不直接对外暴露。
6. 使用 `docker compose --env-file deployment/.env.production -f deployment/compose.yaml exec backend node scripts/check-rpc.cjs` 检查链、代码、日志和历史查询。此命令不签名、不发送交易，也不打印 RPC 凭据。
7. 检查 /healthz、/readyz 和 /admin。CA 尚未部署时 tokenPending 是正常预上线状态，/readyz 为 503，存活检查依然正常。Caddy/容器健康检查使用 /healthz，避免未发币时反复重启。

生产不能使用临时容器磁盘或多个副本；应另外把加密快照复制到另一台机器或对象存储。当前没有上传备份或密钥到任何云服务，两个本机/同宿主卷不能代替异地灾备。

## 恢复账本

先停止原写入服务，保留当前数据库和卷。使用最近的完整备份及匹配的备份密钥，在新目录恢复：

本机：`npm run backup:restore -- --file 完整路径/备份.enc --to 完整路径/新目录`

容器：停止 backend 后，用 `docker compose ... run --rm --no-deps backend node scripts/restore-backup.cjs --file /backups/备份.enc --to /data/restored-新编号`，然后在 Compose 的环境文件设置 ASTRAVA_LEDGER_PATH=/data/restored-新编号，重建 backend。`...` 代表前文相同的 --env-file 与 -f 参数。

工具不会覆盖旧目录。恢复后登录需要重新签名；必须保持签发私钥、链 ID、CA、金库和账本一致。服务会拒绝落后于链上已承诺额度的账本，但尚未提交链上的凭证只能依赖最新备份保全。不能恢复旧快照后继续签发同一序号。

## RPC 与上线限制

DRAW_RPC_URL 为主节点，DRAW_RPC_FALLBACK_URLS 为逗号分隔的备用节点。所有节点必须是同一条链，启动仍验证链 ID、金库代码和签发地址。关闭请求批处理以兼容不支持批量请求的节点。

BNB 官方文档说明部分公共节点关闭 eth_getLogs，因此不能只凭能查询余额就判断 RPC 可用于持仓分券。上线前必须验证日志和历史 eth_call/getCode，并选择有足够配额的生产 RPC。

目前新金库与收税目标已配置，网站真实入口仍关闭。本机已完成运行与测试；尚未选择新的线上部署目标，没有修改旧 PRISMVIA Railway 服务，也没有上传金融签发密钥。

## 本轮验证及未验证项

全量 55 项测试通过，覆盖前端政策、后端账本、凭证领奖、合成、RPC 回退、备份恢复、生产空账本保护、配置校验与后台隔离。Compose 配置校验已通过。本机 Docker 引擎未运行，因此没有完成镜像构建及容器端到端启动；真实扩展钱包/主网领奖与最终生产 RPC 验证仍待上线前执行。无需为本次后端更新重新部署合约。

参考：

- SQLite 在线备份：https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html
- BNB RPC 要求：https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/
