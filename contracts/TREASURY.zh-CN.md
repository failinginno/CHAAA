# ASTRAVA 收税金库

资金路径：代币或平台已收取、已兑换的 BNB 税款 → TaxTreasury → RewardVault → 卡片用户领奖。

TaxTreasury 不会自动向代币交易征税，也不执行兑换。平台必须支持把税款发给合约地址；若税款以代币形式支付，管理员可以通过 withdrawToken 转出，但兑换逻辑需另行接入。收款时只记录事件，不自动调用外部金库。转入奖励金库需要管理员主动调用。

## 管理权限

部署 RewardVault(managementWallet, issuer)，随后部署 TaxTreasury(managementWallet, rewardVault)。两个地址均不能填零地址。管理钱包可使用多签合约；issuer 为后端奖励登记钱包，与管理钱包职责独立。

TaxTreasury 的 owner 拥有以下立即执行的权限，没有时间锁：

- setRewardVault(address)：更换后续转入目标，不自动搬移旧资金。
- forwardToVault(amount) / forwardAllToVault()：将部分或全部 BNB 转到当前目标。
- withdrawBNB(recipient, amount) / withdrawAllBNB(recipient)：向指定地址转出部分或全部 BNB。
- withdrawToken(token, recipient, amount)：转出 ERC20 资产。
- transferOwnership(newOwner)，由新管理钱包调用 acceptOwnership 完成接管。

这意味着管理员能够提走 TaxTreasury 全部资产。该合约不对用户登记奖励债务；网站不能把其中余额计为可立即领取的奖励资金。禁用放弃所有权，避免余额永久失去管理权限。

## 更换奖励金库

1. 部署并核对新的 RewardVault 的 owner、issuer、链 ID。
2. 用管理钱包调用 TaxTreasury.setRewardVault(newVault)。
3. 调用 forwardToVault 或 forwardAllToVault，为新奖励金库注资。
4. 暂停旧服务新抽卡，等待在途订单结算，保留旧配置和数据库用于旧奖励领取。当前后端单金库架构不能把 VAULT_ADDRESS 直接改掉后继续复用旧账本；需要独立服务/数据库，并保留旧领取入口。
5. 旧 RewardVault 的未锁定余额可通过 scheduleMigration(target, reason)，等待 48 小时后 executeMigration 迁移；已锁定奖励继续留在原合约领取，不能由管理员转走。旧金库迁移后永久停止新登记。

收税金库切换不等于把用户奖励数据迁移到新金库，也不改变代币合约自身的税款收款地址。平台税款收款地址应配置为 TaxTreasury；后端现有入库/持仓分券索引继续以实际进入 RewardVault 的资金为准，不重复计算收税金库中的待转资金。

## 构建与验证

Solidity 0.8.30，OpenZeppelin Contracts 5.4.0，优化 200 次，EVM paris。

运行 npm install 后：npm run compile:vault；node --test tests/treasury.test.cjs。

artifacts/TaxTreasury.json 为 ABI 与字节码，TaxTreasury.abi.json 为独立 ABI；artifacts/standard-input.json 包含两份合约及依赖源文件，可用于浏览器源码验证。

已通过本地链资金收取、权限拒绝、目标切换、部分/全部转出、两步管理权转交、原奖励领取验证。没有部署测试网或主网，没有执行真实资金交易。本地验证不等于独立安全审计。

主网部署前还需提供：管理钱包地址、issuer 地址、税款来源代币/平台、税款资产类型和税率配置。无需向开发者提供管理钱包私钥。
