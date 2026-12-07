# 当前方案已调整

按用户要求：保留管理员作为 issuer，使用 admin-wallet 只读后端。无需切换独立 issuer，不等待 48 小时。后端不签名，管理员在管理台逐张确认奖励登记。以下独立 issuer 切换计划仅为历史记录，已停用。最新流程见 OPERATIONS.zh-CN.md。

# 主网接入状态

预留 CA：0x95f7AD321B5Fc0C927296cE01714e38fF5Bb7777

奖励金库：0x62c00cacdbc62d0eb56e53d0e8350146f2363b99

收税金库：0x892a0793aff480239bdddd95f4fa24a43e6b4666

注意：此前聊天中从截图手动转写的收税地址错误。以上地址来自成功的部署交易回执 0xd841ff4c8f0c90532fa95744c381a9824a11917b1e0cc2a9a311c8649cd98a33。请使用部署页面复制功能，不使用之前的错误文本。

2026-12-04 通过 BNB 主网 RPC 只读核对：两份金库的 runtime bytecode 均与 artifacts 一致；管理员均为 0x5d30979f27f9a49c7b39a598f17780f7f45caa3e；收税金库指向上述奖励金库。两者余额为零。预留 CA 暂无代码，尚未发币。完整快照保存在 mainnet-readiness.json，快照不是持续监控。

backend-mainnet.env.example 已填写真实 CA、金库、独立数据库目录和安全的扫描起始区块。DRAW_LIVE_ENABLED 与 DRAW_REWARD_POLICY_APPROVED 保持 false，RPC 与独立 issuer 密钥已配置在本机 backend/.env；公开模板不含密钥。不要把此模板当作已运行服务。

持仓分券、抽卡扣券、奖励预留、签名登录、单卡/批量领奖、未领奖同级卡合成的实现已存在，并以本地链验证。主网没有执行抽卡、转款、登记或合成。

独立 issuer 已在本机创建，公开地址见 issuer-public.json；管理台已能准备权限切换交易。当前链上 issuer 仍为管理员钱包。不要将管理员私钥放入后端；应在最终服务器本地创建专用 issuer，随后管理员通过 scheduleIssuerChange、等待 48 小时、executeIssuerChange 转交登记权限，并仅为 issuer 提供必要 Gas。未完成此步骤前不能声称自动发奖已就绪。

发币后需核实代币 decimals、实际持仓、Flap 的收税目标；核实 RPC 历史持仓查询；税款由管理员转入奖励金库后才计为分券入库和可预留奖励。收税金库中的资金不重复计券。上线时由用户明确开放入口，当前继续本地模拟开发。
