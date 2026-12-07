# ASTRAVA 部署说明

## 静态体验

`npm start` 无需安装依赖。`npm run build` 输出 `dist/`，只包含页面、脚本和资产，不包含后端、密钥、SQLite 或原库备份。Sites manifest 指向 `dist/`。

## 正式服务

需要 Node.js 24、单实例写入与持久化磁盘。`npm install` 后配置 `backend/.env`，运行 `npm run build` 及 `npm run start:live`。

当前使用管理员钱包登记模式：配置 DRAW_REWARD_REGISTRATION=admin-wallet 及 DRAW_MANUAL_ISSUER=管理员地址。服务器不需要、也不读取 issuer 私钥；使用 VoidSigner 只读核对已登记奖励。管理员在本地管理台签名登录，逐张确认 reserveReward 交易。RPC 必须支持快照区块历史 balanceOf/getCode。管理员地址必须匹配金库 issuer。正式环境保留单实例与持久化数据库。

`contracts/RewardVault.sol` 已增加批量领奖及用户主动放弃素材奖励的接口。新规则需要部署此版本金库，旧金库不支持未领奖素材合成。两份主网金库已由用户钱包部署，代码和权限已只读核对；本轮不重新部署，不变更 issuer。尚未进行独立安全审计。后端启动检查链 ID、金库代码、issuer、代币代码及确认，再索引入库与持仓。

完成新项目的代币确认、入库、分券、签名登录、扣券、预留、翻牌、用户领奖及合成端到端验证后，设置 `DRAW_LIVE_ENABLED=true` 与 `DRAW_REWARD_POLICY_APPROVED=true`。两者默认关闭。新身份配置必须使用全新数据库。

静态 Sites 不运行 Node/SQLite。正式服务应由 Node 同源提供页面及 `/api/*`，或使用同源反向代理。旧域名、旧金库、旧数据库未接入本项目。浏览器模拟收藏不能作为领奖凭证。

卡片是账本收藏，并非自动铸造 NFT。随机数为服务端信任模式；链上可验证随机需要独立协议改造。

管理员登记、待发奖 API、订单恢复与当前运行地址见 deployment/OPERATIONS.zh-CN.md。待登记订单不向用户暴露卡面或可领取奖励，全部登记达到确认数后才开放揭晓；等待期间不接受新订单，避免重复占用未锁定资金。
