// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

/// @notice Beneficiary-submitted EIP-712 reward vouchers, no operator transaction per draw.
/// @dev The signer is TRUSTED to allocate funds and to stop issuing before signing a final
/// budget. Off-chain liabilities are not visible until a checkpoint is submitted. Therefore
/// owner withdrawals are impossible while active, including before the first checkpoint.
/// Only a signer-approved FINAL lifetime budget enables retirement and surplus withdrawals.
contract VoucherRewardVault is Ownable2Step, ReentrancyGuard {
    struct Voucher { bytes32 rewardId; address beneficiary; uint256 amount; uint256 sequence; uint8 tier; uint16 artIndex; }
    struct Budget { uint256 totalIssued; uint256 count; bool finalBudget; }
    struct Reward { address beneficiary; uint256 amount; bool claimed; }
    bytes32 private constant DOMAIN_TYPEHASH=keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant VOUCHER_TYPEHASH=keccak256("Voucher(bytes32 rewardId,address beneficiary,uint256 amount,uint256 sequence,uint8 tier,uint16 artIndex)");
    bytes32 private constant BUDGET_TYPEHASH=keccak256("Budget(uint256 totalIssued,uint256 count,bool finalBudget)");
    address public issuer;
    bool public allocationsPaused;
    bool public retired;
    uint256 public committedIssued;
    uint256 public committedCount;
    uint256 public totalPaid;
    uint256 public totalForfeited;
    uint256 public totalRegistered;
    mapping(bytes32=>Reward) public rewards;
    mapping(bytes32=>bool) public fusionConsumed;
    mapping(uint256=>bytes32) public sequenceReward;
    mapping(bytes32=>bytes32) public voucherHashes;
    error InvalidVoucher(); error InvalidBudget(); error InvalidSignature(); error NotBeneficiary();
    error AlreadyUsed(); error InvalidBatch(); error InsufficientBalance(); error TransferFailed();
    error ActiveVault(); error RenounceDisabled(); error InvalidAddress();
    event Funded(address indexed sender,uint256 amount);
    event BudgetCommitted(uint256 totalIssued,uint256 count);
    event RewardReserved(bytes32 indexed rewardId,address indexed beneficiary,uint256 amount);
    event RewardClaimed(bytes32 indexed rewardId,address indexed beneficiary,address indexed recipient,uint256 amount);
    event FusionRewardsForfeited(address indexed beneficiary,bytes32[] rewardIds,uint256 released);
    event AllocationsPauseChanged(bool paused);
    event VaultRetired(uint256 finalIssued,uint256 finalCount);
    event SurplusWithdrawn(address indexed recipient,uint256 amount);
    constructor(address managementWallet,address voucherSigner) Ownable(managementWallet) { _address(voucherSigner); issuer=voucherSigner; }
    receive() external payable { emit Funded(msg.sender,msg.value); }
    function supportsRewardVouchers() external pure returns(bool){return true;}
    function supportsBatchClaims() external pure returns(bool){return true;}
    function supportsFusionForfeit() external pure returns(bool){return true;}
    // Domain binds every signature to this chain and this exact vault. No cached immutables.
    function domainSeparator() public view returns(bytes32){return keccak256(abi.encode(DOMAIN_TYPEHASH,keccak256("ASTRAVA Reward Vouchers"),keccak256("1"),block.chainid,address(this)));}
    function _verify(bytes32 structHash,bytes calldata signature) private view {if(ECDSA.recover(keccak256(abi.encodePacked(hex"1901",domainSeparator(),structHash)),signature)!=issuer)revert InvalidSignature();}
    function totalReserved() public view returns(uint256){return committedIssued-totalPaid-totalForfeited;}
    function availableBalance() public view returns(uint256){return address(this).balance-totalReserved();}
    function _budget(Budget calldata b,bytes calldata sig) private {
        _verify(keccak256(abi.encode(BUDGET_TYPEHASH,b.totalIssued,b.count,b.finalBudget)),sig);
        if(b.count<committedCount){if(b.totalIssued>committedIssued)revert InvalidBudget();return;}
        if(b.count==committedCount){if(b.totalIssued!=committedIssued)revert InvalidBudget();return;}
        if(retired||b.totalIssued<=committedIssued||b.totalIssued-committedIssued>availableBalance())revert InvalidBudget();
        committedIssued=b.totalIssued;committedCount=b.count;emit BudgetCommitted(b.totalIssued,b.count);
    }
    function checkpoint(Budget calldata b,bytes calldata sig) external nonReentrant {_budget(b,sig);}
    function _register(Voucher calldata v,bytes calldata sig) private {
        if(v.beneficiary!=msg.sender)revert NotBeneficiary();
        if(v.rewardId==bytes32(0)||v.amount==0||v.sequence==0||v.sequence>committedCount||v.tier>4)revert InvalidVoucher();
        bytes32 h=keccak256(abi.encode(VOUCHER_TYPEHASH,v.rewardId,v.beneficiary,v.amount,v.sequence,v.tier,v.artIndex));_verify(h,sig);
        if(rewards[v.rewardId].amount>0){if(voucherHashes[v.rewardId]!=h)revert InvalidVoucher();return;}
        if(sequenceReward[v.sequence]!=bytes32(0)||totalRegistered+v.amount>committedIssued)revert InvalidVoucher();
        sequenceReward[v.sequence]=v.rewardId;voucherHashes[v.rewardId]=h;totalRegistered+=v.amount;
        rewards[v.rewardId]=Reward(v.beneficiary,v.amount,false);emit RewardReserved(v.rewardId,v.beneficiary,v.amount);
    }
    function claimVouchers(Voucher[] calldata vs,bytes[] calldata signatures,Budget calldata b,bytes calldata budgetSignature) external nonReentrant {
        if(vs.length==0||vs.length>40||vs.length!=signatures.length)revert InvalidBatch();_budget(b,budgetSignature);uint256 total;
        for(uint256 i;i<vs.length;++i){_register(vs[i],signatures[i]);bytes32 id=vs[i].rewardId;Reward storage r=rewards[id];if(r.claimed||fusionConsumed[id])revert AlreadyUsed();r.claimed=true;total+=r.amount;emit RewardClaimed(id,msg.sender,msg.sender,r.amount);}
        totalPaid+=total;(bool sent,)=payable(msg.sender).call{value:total}("");if(!sent)revert TransferFailed();
    }
    function forfeitVouchers(Voucher[] calldata vs,bytes[] calldata signatures,Budget calldata b,bytes calldata budgetSignature) external nonReentrant {
        if(vs.length==0||vs.length>5||vs.length!=signatures.length)revert InvalidBatch();_budget(b,budgetSignature);uint256 released;bytes32[] memory ids=new bytes32[](vs.length);
        for(uint256 i;i<vs.length;++i){if(vs[i].tier>=4||vs[i].tier!=vs[0].tier)revert InvalidVoucher();_register(vs[i],signatures[i]);bytes32 id=vs[i].rewardId;Reward storage r=rewards[id];if(r.claimed||fusionConsumed[id])revert AlreadyUsed();fusionConsumed[id]=true;released+=r.amount;ids[i]=id;}
        totalForfeited+=released;emit FusionRewardsForfeited(msg.sender,ids,released);
    }
    /// @notice Pausing signals the backend to stop issuance, but never blocks existing vouchers.
    function setAllocationsPaused(bool paused) external onlyOwner {if(retired&&!paused)revert ActiveVault();allocationsPaused=paused;emit AllocationsPauseChanged(paused);}
    /// @notice Backend must durably close issuance BEFORE signing this final lifetime budget.
    function retire(Budget calldata finalBudget,bytes calldata sig) external onlyOwner nonReentrant {
        if(retired||!finalBudget.finalBudget||finalBudget.count<committedCount)revert InvalidBudget();_budget(finalBudget,sig);retired=true;allocationsPaused=true;emit VaultRetired(committedIssued,committedCount);
    }
    function withdrawSurplus(address payable recipient,uint256 amount) external onlyOwner nonReentrant {
        if(!retired)revert ActiveVault();_address(recipient);if(amount==0||amount>availableBalance())revert InsufficientBalance();(bool sent,)=recipient.call{value:amount}("");if(!sent)revert TransferFailed();emit SurplusWithdrawn(recipient,amount);
    }
    function _address(address a) private view {if(a==address(0)||a==address(this))revert InvalidAddress();}
    function renounceOwnership() public view override onlyOwner {revert RenounceDisabled();}
}
