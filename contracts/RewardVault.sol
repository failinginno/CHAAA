// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title RewardVault
/// @notice Holds native BNB, backs registered rewards, and permits delayed migration of surplus.
/// @dev This is a payout vault, NOT a randomness, NFT, token-payment or Flap adapter contract.
///      The issuer is trusted to register legitimate final draw outcomes, once per draw.
///      Only on-chain registered rewards are protected; off-chain cards are not liabilities here.
contract RewardVault is Ownable2Step, ReentrancyGuard {
    uint64 public constant ADMIN_DELAY = 48 hours;

    struct Reward {
        address beneficiary;
        uint256 amount;
        bool claimed;
    }

    struct Migration {
        address payable target;
        uint64 executableAt;
    }

    address public issuer;
    address public pendingIssuer;
    uint64 public issuerChangeAt;
    bool public allocationsPaused;
    bool public retired;
    uint256 public totalReserved;
    mapping(bytes32 rewardId => Reward) public rewards;
    mapping(bytes32 rewardId => bool) public fusionConsumed;
    Migration public pendingMigration;

    error InvalidAddress();
    error InvalidReward();
    error NotIssuer();
    error AllocationsUnavailable();
    error DuplicateReward();
    error InsufficientAvailableBalance();
    error UnknownReward();
    error NotBeneficiary();
    error AlreadyClaimed();
    error RewardConsumed();
    error InvalidBatch();
    error TransferFailed();
    error PendingOperation();
    error NoPendingOperation();
    error DelayNotElapsed();
    error VaultRetired();
    error NoAvailableBalance();
    error ReasonRequired();
    error RenounceDisabled();

    event Funded(address indexed sender, uint256 amount);
    event RewardReserved(bytes32 indexed rewardId, address indexed beneficiary, uint256 amount);
    event RewardClaimed(bytes32 indexed rewardId, address indexed beneficiary, address indexed recipient, uint256 amount);
    event FusionRewardsForfeited(address indexed beneficiary, bytes32[] rewardIds, uint256 released);
    event AllocationsPauseChanged(bool paused);
    event IssuerChangeScheduled(address indexed previousIssuer, address indexed nextIssuer, uint64 executableAt);
    event IssuerChangeCancelled(address indexed nextIssuer);
    event IssuerChanged(address indexed previousIssuer, address indexed nextIssuer);
    event MigrationScheduled(address indexed target, uint64 executableAt, string reason);
    event MigrationCancelled(address indexed target);
    event SurplusMigrated(address indexed target, uint256 amount, uint256 reservedRemaining);

    constructor(address initialOwner, address initialIssuer) Ownable(initialOwner) {
        _checkAddress(initialIssuer);
        issuer = initialIssuer;
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    function availableBalance() public view returns (uint256) {
        return address(this).balance - totalReserved;
    }

    /// @notice The issuer must finalize a draw and reserve its payout before showing it as redeemable.
    /// @dev No owner override, expiry, cancellation, or reduction exists for a reserved reward.
    function reserveReward(bytes32 rewardId, address beneficiary, uint256 amount) external nonReentrant {
        if (msg.sender != issuer) revert NotIssuer();
        if (retired || allocationsPaused) revert AllocationsUnavailable();
        _checkAddress(beneficiary);
        if (rewardId == bytes32(0) || amount == 0) revert InvalidReward();
        if (rewards[rewardId].amount != 0) revert DuplicateReward();
        if (amount > availableBalance()) revert InsufficientAvailableBalance();

        rewards[rewardId] = Reward(beneficiary, amount, false);
        totalReserved += amount;
        emit RewardReserved(rewardId, beneficiary, amount);
    }

    /// @notice A website can call this after the beneficiary connects their wallet.
    function claim(bytes32 rewardId) external nonReentrant {
        _claim(rewardId, payable(msg.sender));
    }

    function supportsBatchClaims() external pure returns (bool) { return true; }
    function supportsFusionForfeit() external pure returns (bool) { return true; }

    /// @notice Claim up to 40 owned rewards with one wallet transaction and one BNB transfer.
    function claimMany(bytes32[] calldata rewardIds) external nonReentrant {
        if (rewardIds.length == 0 || rewardIds.length > 40) revert InvalidBatch();
        uint256 total;
        for (uint256 i; i < rewardIds.length; ++i) {
            Reward storage reward = rewards[rewardIds[i]];
            if (reward.amount == 0) revert UnknownReward();
            if (reward.beneficiary != msg.sender) revert NotBeneficiary();
            if (reward.claimed) revert AlreadyClaimed();
            if (fusionConsumed[rewardIds[i]]) revert RewardConsumed();
            reward.claimed = true;
            total += reward.amount;
            emit RewardClaimed(rewardIds[i], msg.sender, msg.sender, reward.amount);
        }
        totalReserved -= total;
        (bool sent,) = payable(msg.sender).call{value: total}("");
        if (!sent) revert TransferFailed();
    }

    /// @notice Only the beneficiary can irreversibly consume unclaimed draw rewards for fusion.
    /// @dev Grade, outcome and collectible-only materials are validated by the authenticated service.
    function forfeitForFusion(bytes32[] calldata rewardIds) external nonReentrant {
        if (rewardIds.length == 0 || rewardIds.length > 5) revert InvalidBatch();
        uint256 released;
        for (uint256 i; i < rewardIds.length; ++i) {
            Reward storage reward = rewards[rewardIds[i]];
            if (reward.amount == 0) revert UnknownReward();
            if (reward.beneficiary != msg.sender) revert NotBeneficiary();
            if (reward.claimed) revert AlreadyClaimed();
            if (fusionConsumed[rewardIds[i]]) revert RewardConsumed();
            fusionConsumed[rewardIds[i]] = true;
            released += reward.amount;
        }
        totalReserved -= released;
        emit FusionRewardsForfeited(msg.sender, rewardIds, released);
    }

    /// @notice Lets a beneficiary smart wallet select a receiver that accepts native BNB.
    /// @dev Only the recorded beneficiary can authorize this; the owner cannot redirect claims.
    function claimTo(bytes32 rewardId, address payable recipient) external nonReentrant {
        _checkAddress(recipient);
        _claim(rewardId, recipient);
    }

    function _claim(bytes32 rewardId, address payable recipient) private {
        Reward storage reward = rewards[rewardId];
        if (reward.amount == 0) revert UnknownReward();
        if (msg.sender != reward.beneficiary) revert NotBeneficiary();
        if (reward.claimed) revert AlreadyClaimed();
        if (fusionConsumed[rewardId]) revert RewardConsumed();

        uint256 amount = reward.amount;
        reward.claimed = true;
        totalReserved -= amount;
        (bool sent,) = recipient.call{value: amount}("");
        if (!sent) revert TransferFailed();
        emit RewardClaimed(rewardId, reward.beneficiary, recipient, amount);
    }

    /// @notice Pauses only new reward registration. Existing claims are NEVER paused.
    function setAllocationsPaused(bool paused) external onlyOwner nonReentrant {
        if (!paused && retired) revert VaultRetired();
        if (!paused && pendingMigration.target != address(0)) revert PendingOperation();
        allocationsPaused = paused;
        emit AllocationsPauseChanged(paused);
    }

    /// @notice Issuer rotation is delayed because the issuer controls allocation of free funds.
    function scheduleIssuerChange(address nextIssuer) external onlyOwner nonReentrant {
        if (retired) revert VaultRetired();
        _checkAddress(nextIssuer);
        if (pendingIssuer != address(0)) revert PendingOperation();
        pendingIssuer = nextIssuer;
        issuerChangeAt = uint64(block.timestamp + ADMIN_DELAY);
        emit IssuerChangeScheduled(issuer, nextIssuer, issuerChangeAt);
    }

    function cancelIssuerChange() external onlyOwner nonReentrant {
        address nextIssuer = pendingIssuer;
        if (nextIssuer == address(0)) revert NoPendingOperation();
        delete pendingIssuer;
        delete issuerChangeAt;
        emit IssuerChangeCancelled(nextIssuer);
    }

    function executeIssuerChange() external onlyOwner nonReentrant {
        address nextIssuer = pendingIssuer;
        if (nextIssuer == address(0)) revert NoPendingOperation();
        if (retired) revert VaultRetired();
        if (block.timestamp < issuerChangeAt) revert DelayNotElapsed();
        address previousIssuer = issuer;
        issuer = nextIssuer;
        delete pendingIssuer;
        delete issuerChangeAt;
        emit IssuerChanged(previousIssuer, nextIssuer);
    }

    /// @notice Publish an exit destination and reason; automatically stop new allocations.
    /// @dev Supports a new contract OR a public management wallet. Never sweeps reserved BNB.
    function scheduleMigration(address payable target, string calldata reason) external onlyOwner nonReentrant {
        _checkAddress(target);
        if (bytes(reason).length == 0) revert ReasonRequired();
        if (pendingMigration.target != address(0)) revert PendingOperation();
        allocationsPaused = true;
        pendingMigration = Migration(target, uint64(block.timestamp + ADMIN_DELAY));
        emit AllocationsPauseChanged(true);
        emit MigrationScheduled(target, pendingMigration.executableAt, reason);
    }

    /// @notice Cancelling does not resume allocations; the owner must explicitly resume them.
    function cancelMigration() external onlyOwner nonReentrant {
        address target = pendingMigration.target;
        if (target == address(0)) revert NoPendingOperation();
        delete pendingMigration;
        emit MigrationCancelled(target);
    }

    /// @notice Move ALL currently unreserved BNB after the delay and permanently retire issuance.
    /// @dev Claims remain on this contract. Later accidental tax receipts can be migrated with a NEW delay.
    ///      A failed transfer reverts retirement and preserves the pending proposal for retry/cancellation.
    function executeMigration() external onlyOwner nonReentrant {
        Migration memory proposal = pendingMigration;
        if (proposal.target == address(0)) revert NoPendingOperation();
        if (block.timestamp < proposal.executableAt) revert DelayNotElapsed();
        uint256 amount = availableBalance();
        if (amount == 0) revert NoAvailableBalance();

        delete pendingMigration;
        allocationsPaused = true;
        retired = true;
        (bool sent,) = proposal.target.call{value: amount}("");
        if (!sent) revert TransferFailed();
        emit SurplusMigrated(proposal.target, amount, totalReserved);
    }

    /// @dev Renouncing could permanently strand surplus and prevent future migration.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    function _checkAddress(address account) private view {
        if (account == address(0) || account == address(this)) revert InvalidAddress();
    }
}
