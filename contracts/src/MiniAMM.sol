// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockToken} from "./MockToken.sol";

/// @title MiniAMM — AMM constant-product (x*y=k) untuk pasangan mUSD/mHSK.
/// @notice Venue trading self-deploy di HSK Chain testnet (menggantikan
///         HSKSwap yang tidak punya kontrak publik). Fee swap 0,3% seperti
///         Uniswap V2 klasik. Token A = mUSD (quote), Token B = mHSK (base).
contract MiniAMM {
    MockToken public immutable tokenA; // mUSD
    MockToken public immutable tokenB; // mHSK

    uint256 public reserveA;
    uint256 public reserveB;

    uint256 public totalShares;
    mapping(address => uint256) public shares;

    uint256 private _lock = 1;

    uint256 public constant FEE_NUM = 997;
    uint256 public constant FEE_DEN = 1000;

    event LiquidityAdded(address indexed provider, uint256 amountA, uint256 amountB, uint256 share);
    event LiquidityRemoved(address indexed provider, uint256 amountA, uint256 amountB, uint256 share);
    event Swap(address indexed trader, bool aForB, uint256 amountIn, uint256 amountOut);

    modifier nonReentrant() {
        require(_lock == 1, "MiniAMM: reentrant");
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(address _tokenA, address _tokenB) {
        require(_tokenA != address(0) && _tokenB != address(0), "MiniAMM: zero token");
        tokenA = MockToken(_tokenA);
        tokenB = MockToken(_tokenB);
    }

    /// @notice Tambah likuiditas. Kedua token ditarik dari pemanggil.
    /// @return share Jumlah share LP yang diterbitkan.
    function addLiquidity(uint256 amountA, uint256 amountB) external nonReentrant returns (uint256 share) {
        require(amountA > 0 && amountB > 0, "MiniAMM: zero amount");
        require(tokenA.transferFrom(msg.sender, address(this), amountA), "MiniAMM: transfer A failed");
        require(tokenB.transferFrom(msg.sender, address(this), amountB), "MiniAMM: transfer B failed");

        if (totalShares == 0) {
            share = _sqrt(amountA * amountB);
        } else {
            uint256 shareA = (amountA * totalShares) / reserveA;
            uint256 shareB = (amountB * totalShares) / reserveB;
            share = shareA < shareB ? shareA : shareB;
        }
        require(share > 0, "MiniAMM: zero share");

        reserveA += amountA;
        reserveB += amountB;
        totalShares += share;
        shares[msg.sender] += share;
        emit LiquidityAdded(msg.sender, amountA, amountB, share);
    }

    /// @notice Tarik likuiditas proporsional terhadap share.
    function removeLiquidity(uint256 share) external nonReentrant returns (uint256 amountA, uint256 amountB) {
        require(share > 0 && shares[msg.sender] >= share, "MiniAMM: bad share");
        amountA = (share * reserveA) / totalShares;
        amountB = (share * reserveB) / totalShares;
        shares[msg.sender] -= share;
        totalShares -= share;
        reserveA -= amountA;
        reserveB -= amountB;
        require(tokenA.transfer(msg.sender, amountA), "MiniAMM: transfer A failed");
        require(tokenB.transfer(msg.sender, amountB), "MiniAMM: transfer B failed");
        emit LiquidityRemoved(msg.sender, amountA, amountB, share);
    }

    /// @notice Swap mUSD -> mHSK. Token masuk ditarik dari pemanggil,
    ///         token keluar dikirim ke pemanggil.
    function swapAForB(uint256 amountIn) external nonReentrant returns (uint256 amountOut) {
        amountOut = _swap(true, amountIn);
    }

    /// @notice Swap mHSK -> mUSD.
    function swapBForA(uint256 amountIn) external nonReentrant returns (uint256 amountOut) {
        amountOut = _swap(false, amountIn);
    }

    function _swap(bool aForB, uint256 amountIn) internal returns (uint256 amountOut) {
        require(amountIn > 0, "MiniAMM: zero input");
        require(reserveA > 0 && reserveB > 0, "MiniAMM: no liquidity");

        (MockToken tokenIn, MockToken tokenOut, uint256 reserveIn, uint256 reserveOut) = aForB
            ? (tokenA, tokenB, reserveA, reserveB)
            : (tokenB, tokenA, reserveB, reserveA);

        amountOut = getAmountOut(amountIn, reserveIn, reserveOut);
        require(amountOut > 0 && amountOut < reserveOut, "MiniAMM: bad output");

        require(tokenIn.transferFrom(msg.sender, address(this), amountIn), "MiniAMM: transfer in failed");

        // Invariant x*y=k (setelah fee) tidak boleh turun.
        uint256 newReserveIn = reserveIn + amountIn;
        uint256 newReserveOut = reserveOut - amountOut;
        require(newReserveIn * newReserveOut >= reserveIn * reserveOut, "MiniAMM: invariant broken");

        if (aForB) {
            reserveA = newReserveIn;
            reserveB = newReserveOut;
        } else {
            reserveB = newReserveIn;
            reserveA = newReserveOut;
        }

        require(tokenOut.transfer(msg.sender, amountOut), "MiniAMM: transfer out failed");
        emit Swap(msg.sender, aForB, amountIn, amountOut);
    }

    /// @notice Rumus output constant-product dengan fee 0,3%.
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut) public pure returns (uint256) {
        require(reserveIn > 0 && reserveOut > 0, "MiniAMM: no liquidity");
        uint256 amountInWithFee = amountIn * FEE_NUM;
        return (amountInWithFee * reserveOut) / (reserveIn * FEE_DEN + amountInWithFee);
    }

    /// @notice Harga spot mHSK dalam mUSD, diskalakan 1e18
    ///         (berapa mUSD untuk 1 mHSK menurut reserve saat ini).
    function spotPriceBInA() external view returns (uint256) {
        require(reserveB > 0, "MiniAMM: no liquidity");
        return (reserveA * 1e18) / reserveB;
    }

    function _sqrt(uint256 y) internal pure returns (uint256 z) {
        if (y > 3) {
            z = y;
            uint256 x = y / 2 + 1;
            while (x < z) {
                z = x;
                x = (y / x + x) / 2;
            }
        } else if (y != 0) {
            z = 1;
        }
    }
}
