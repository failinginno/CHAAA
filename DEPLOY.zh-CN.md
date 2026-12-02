# MOONBOP 部署说明

## 静态体验

`npm start` 无需安装依赖。`npm run build` 输出 `dist/`，只包含页面、脚本和资产，不包含后端、密钥、SQLite 或原库备份。Sites manifest 指向 `dist/`。

## 正式服务

需要 Node.js 24、单实例写入与持久化磁盘。`npm install` 后配置 `backend/.env`，运行 `npm run build` 及 `npm run start:live`。

新项目必须提供代币地址、兼容 RewardVault 地址、独立收款地址、RPC、起始区块及服务器 issuer 私钥。RPC 必须支持快照区块上的历史 balanceOf/getCode。issuer 必须匹配金库，并留足 gas。配置参考 `.env.example`，私钥只放服务器。

`contracts/RewardVault.sol` 是旧机制兼容的源码。部署时传入新的 owner、issuer；本任务没有部署或审计新主网合约。后端启动检查链 ID、金库代码、issuer、代币代码及确认，再索引入库与持仓。

完成新项目的代币确认、入库、分券、签名登录、扣券、预留、翻牌、用户领奖及合成端到端验证后，设置 `DRAW_LIVE_ENABLED=true` 与 `DRAW_REWARD_POLICY_APPROVED=true`。两者默认关闭。新身份配置必须使用全新数据库。

静态 Sites 不运行 Node/SQLite。正式服务应由 Node 同源提供页面及 `/api/*`，或使用同源反向代理。旧域名、旧金库、旧数据库未接入本项目。浏览器模拟收藏不能作为领奖凭证。

卡片是账本收藏，并非自动铸造 NFT。随机数为服务端信任模式；链上可验证随机需要独立协议改造。
