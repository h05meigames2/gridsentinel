// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockToken} from "../src/MockToken.sol";
import {MiniAMM} from "../src/MiniAMM.sol";
import {RiskVault} from "../src/RiskVault.sol";

/// @notice Interface cheatcode Foundry minimal (tanpa forge-std) — cukup
///         untuk prank / expectRevert / warp yang dipakai test ini.
interface Vm {
    function prank(address msgSender) external;
    function expectRevert() external;
    function warp(uint256 newTimestamp) external;
}

/// @notice Test runner gaya Foundry tanpa dependensi eksternal:
///         fungsi test* dijalankan `forge test`, assert bawaan Solidity.
contract GridSentinelTest {
    Vm internal constant vm = Vm(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    MockToken internal usd;
    MockToken internal hsk;
    MiniAMM internal amm;
    RiskVault internal vault;

    address internal agent = address(0xA6E7);
    address internal stranger = address(0x57AA);
    address internal whale = address(0xBEEF1);

    uint256 internal constant POOL_SEED = 100_000 ether;
    uint256 internal constant VAULT_FUND = 10_000 ether;

    function setUp() public {
        usd = new MockToken("Mock USD", "mUSD");
        hsk = new MockToken("Mock HSK", "mHSK");
        amm = new MiniAMM(address(usd), address(hsk));
        vault = new RiskVault(address(usd), address(hsk), address(amm));

        // Seed pool: 100.000 mUSD / 100.000 mHSK -> harga awal 1 mHSK = 1 mUSD.
        usd.mint(address(this), POOL_SEED);
        hsk.mint(address(this), POOL_SEED);
        usd.approve(address(amm), POOL_SEED);
        hsk.approve(address(amm), POOL_SEED);
        amm.addLiquidity(POOL_SEED, POOL_SEED);

        // Danai vault 10.000 mUSD + tunjuk agen.
        usd.mint(address(this), VAULT_FUND);
        usd.approve(address(vault), VAULT_FUND);
        vault.deposit(VAULT_FUND);
        vault.setAgent(agent);
    }

    // ------------------------------------------------------------ AMM ---

    function testSwapBothDirections() public {
        address trader = address(0x7ADE);
        usd.mint(trader, 10_000 ether);
        hsk.mint(trader, 10_000 ether);

        // A -> B
        vm.prank(trader);
        usd.approve(address(amm), 1_000 ether);
        vm.prank(trader);
        uint256 outB = amm.swapAForB(1_000 ether);
        assert(outB > 0);
        assert(hsk.balanceOf(trader) == 10_000 ether + outB);

        // B -> A
        vm.prank(trader);
        hsk.approve(address(amm), 500 ether);
        vm.prank(trader);
        uint256 outA = amm.swapBForA(500 ether);
        assert(outA > 0);
        assert(usd.balanceOf(trader) == 10_000 ether - 1_000 ether + outA);

        // Harga spot masih terdefinisi dan positif setelah dua arah swap.
        assert(amm.spotPriceBInA() > 0);
    }

    function testMintCapEnforced() public {
        vm.expectRevert();
        usd.mint(address(this), 1_000_001 ether);
    }

    // ----------------------------------------------------------- Vault ---

    function testVaultRoundtripWithinLimits() public {
        // Batas default 25% dari 10.000 = 2.500 mUSD per trade.
        vm.prank(agent);
        uint256 hskOut = vault.buyHSK(2_000 ether);
        assert(hskOut > 0);
        assert(hsk.balanceOf(address(vault)) == hskOut);
        assert(vault.portfolioValue() > 9_900 ether); // hanya tergerus fee AMM

        vm.prank(agent);
        uint256 usdOut = vault.sellHSK(hskOut / 2);
        assert(usdOut > 0);
    }

    function testVaultRejectsOversizedTrade() public {
        // 3.000 > batas 2.500 (25% x 10.000) -> harus ditolak vault.
        vm.prank(agent);
        vm.expectRevert();
        vault.buyHSK(3_000 ether);

        // Trade tepat di bawah batas tetap diterima (kontrol positif).
        vm.prank(agent);
        uint256 out = vault.buyHSK(2_500 ether);
        assert(out > 0);
    }

    function testNonAgentRejected() public {
        vm.prank(stranger);
        vm.expectRevert();
        vault.buyHSK(100 ether);

        vm.prank(stranger);
        vm.expectRevert();
        vault.sellHSK(100 ether);
    }

    function testOwnerPauseBlocksAgent() public {
        vault.pause();
        vm.prank(agent);
        vm.expectRevert();
        vault.buyHSK(100 ether);

        vault.resume();
        vm.prank(agent);
        uint256 out = vault.buyHSK(100 ether);
        assert(out > 0);
    }

    function testAutoPauseOnDailyLoss() public {
        // 1) Agen membeli mHSK dalam batas: 2.500 mUSD (25% portofolio).
        vm.prank(agent);
        uint256 hskOut = vault.buyHSK(2_500 ether);
        assert(hskOut > 0);
        assert(!vault.lossBreached());

        // 2) Harga mHSK dihancurkan pihak luar: whale menjual 200.000 mHSK
        //    langsung ke AMM -> harga spot jatuh ~89%.
        hsk.mint(whale, 200_000 ether);
        vm.prank(whale);
        hsk.approve(address(amm), 200_000 ether);
        vm.prank(whale);
        amm.swapBForA(200_000 ether);

        // Nilai portofolio vault: 7.500 mUSD + mHSK yang kini bernilai ~277
        // -> jauh di bawah lantai 90% x 10.000 = 9.000.
        assert(vault.lossBreached());

        // 3) Trade berikutnya DITOLAK langsung oleh pemeriksaan di dalam trade.
        vm.prank(agent);
        vm.expectRevert();
        vault.buyHSK(100 ether);

        // 4) enforceRisk mengunci auto-pause secara persisten.
        vault.enforceRisk();
        assert(vault.autoPaused());
        assert(vault.tradingHalted());

        vm.prank(agent);
        vm.expectRevert();
        vault.sellHSK(10 ether);

        // 5) Owner resume -> snapshot hari diambil ulang dari nilai sekarang,
        //    trade kecil jalan lagi.
        vault.resume();
        assert(!vault.autoPaused());
        vm.prank(agent);
        uint256 out = vault.buyHSK(100 ether);
        assert(out > 0);
    }

    function testDailySnapshotResetsNextDay() public {
        vm.prank(agent);
        vault.buyHSK(2_500 ether);

        uint256 dayBefore = vault.dayIndex();
        uint256 valueBefore = vault.dayStartValue();

        // Lewati tengah malam -> panggilan berikutnya menyegarkan snapshot.
        vm.warp(block.timestamp + 1 days + 1);
        vault.enforceRisk();
        assert(vault.dayIndex() == dayBefore + 1);
        assert(vault.dayStartValue() != valueBefore);
        assert(vault.dayStartValue() == vault.portfolioValue());
    }
}
