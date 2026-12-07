# 4RELIC Vercel 部署

导入本项目仓库，Framework Preset 选择 Other，Build Command 使用 npm run build，Output Directory 使用 dist，Node.js 使用 24。项目已提供 vercel.json。

此配置只部署前端；没有连接独立后端时，/api/config 返回未配置状态，不能抽卡，不生成模拟数据。

正式后端仍需单实例 Node.js 24、持久化磁盘、加密备份和支持历史查询的 BNB RPC，按 BACKEND.zh-CN.md 部署。确定后端 HTTPS 地址后，将 Vercel 的 /api/* 反向代理到该后端，并配置后端 DRAW_ORIGIN 为网站公开域名，再验证钱包登录、真实分券、抽卡和领奖。不要把 issuer 私钥添加到静态构建变量中。

现有金库签名域 ASTRAVA Reward Vouchers 是已部署协议的一部分，改名为 4RELIC 后保留不变。
