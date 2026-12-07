// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @notice Receives already-collected taxes. It does not tax token trades or swap tokens.
/// @dev Owner can immediately redirect and withdraw all treasury assets. This is NOT
/// a reward-liability vault. Never register user rewards against its balance.
contract TaxTreasury is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;
    address payable public rewardVault;
    error InvalidAddress();
    error InvalidAmount();
    error TransferFailed();
    error RenounceDisabled();
    event TaxReceived(address indexed sender, uint256 amount);
    event RewardVaultChanged(address indexed previousVault, address indexed nextVault);
    event BNBTransferred(address indexed recipient, uint256 amount, bool toRewardVault);
    event TokenTransferred(address indexed token, address indexed recipient, uint256 amount);

    constructor(address managementWallet, address payable initialRewardVault) Ownable(managementWallet) {
        _check(initialRewardVault);
        rewardVault = initialRewardVault;
        emit RewardVaultChanged(address(0), initialRewardVault);
    }

    // No automatic external call: receiving tax remains independent of destination behavior.
    receive() external payable { emit TaxReceived(msg.sender, msg.value); }
    function depositTax() external payable { emit TaxReceived(msg.sender, msg.value); }

    /// @notice Changes future forwarding only; does not move balances or old reward obligations.
    function setRewardVault(address payable nextVault) external onlyOwner nonReentrant {
        _check(nextVault);
        address previous = rewardVault;
        rewardVault = nextVault;
        emit RewardVaultChanged(previous, nextVault);
    }

    function forwardToVault(uint256 amount) external onlyOwner nonReentrant {
        _send(rewardVault, amount, true);
    }
    function forwardAllToVault() external onlyOwner nonReentrant {
        _send(rewardVault, address(this).balance, true);
    }
    function withdrawBNB(address payable recipient, uint256 amount) external onlyOwner nonReentrant {
        _send(recipient, amount, false);
    }
    function withdrawAllBNB(address payable recipient) external onlyOwner nonReentrant {
        _send(recipient, address(this).balance, false);
    }
    function withdrawToken(IERC20 token, address recipient, uint256 amount) external onlyOwner nonReentrant {
        _check(recipient);
        if (address(token).code.length == 0) revert InvalidAddress();
        if (amount == 0) revert InvalidAmount();
        token.safeTransfer(recipient, amount);
        emit TokenTransferred(address(token), recipient, amount);
    }
    function _send(address payable recipient, uint256 amount, bool forwarding) private {
        _check(recipient);
        if (amount == 0 || amount > address(this).balance) revert InvalidAmount();
        (bool sent,) = recipient.call{value: amount}("");
        if (!sent) revert TransferFailed();
        emit BNBTransferred(recipient, amount, forwarding);
    }
    function _check(address account) private view {
        if (account == address(0) || account == address(this)) revert InvalidAddress();
    }
    function renounceOwnership() public view override onlyOwner { revert RenounceDisabled(); }
}
