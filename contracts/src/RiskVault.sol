// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockToken} from "./MockToken.sol";
import {MiniAMM} from "./MiniAMM.sol";

/// @title RiskVault — brankas agen GridSentinel dengan penegakan risiko ON-CHAIN.
/// @notice Vault memegang dana agen (mUSD + mHSK hasil trade). Agen HANYA bisa
///         trading lewat vault ini ke MiniAMM, dan vault menegakkan aturan
///         risiko di level kontrak — bukan sekadar janji kode off-chain:
///         (a) ukuran trade maksimum per transaksi (bps dari nilai portofolio),
///         (b) batas rugi harian: snapshot nilai portofolio di awal hari;
///             bila nilai jatuh melewati batas, vault AUTO-PAUSE dan menolak
///             semua trade sampai owner me-resume,
///         (c) pause/resume manual oleh owner,
///         (d) hanya alamat agen yang ditunjuk yang boleh memanggil trade.
contract RiskVault {
    MockToken public immutable usd; // mUSD (quote)
    MockToken public immutable hsk; // mHSK (base)
    MiniAMM public immutable amm;

    address public owner;
    address public agent;

    /// @notice Batas ukuran satu trade, dalam basis poin dari nilai portofolio.
    uint256 public maxTradeBps = 2500; // 25%
    /// @notice Batas rugi harian, dalam basis poin dari nilai awal hari.
    uint256 public maxDailyLossBps = 1000; // 10%

    bool public paused; // pause manual owner
    bool public autoPaused; // pause otomatis karena batas rugi harian

    uint256 public dayIndex; // block.timestamp / 1 days saat snapshot diambil
    uint256 public dayStartValue; // nilai portofolio (mUSD) di awal hari
    bool public daySet; // true setelah snapshot hari pertama diambil

    event Deposited(address indexed from, uint256 amountUsd);
    event AgentSet(address indexed agent);
    event LimitsSet(uint256 maxTradeBps, uint256 maxDailyLossBps);
    event Paused(bool manual);
    event AutoPaused(uint256 portfolioValue, uint256 dayStartValue);
    event Resumed();
    event TradeBuy(address indexed agent, uint256 usdIn, uint256 hskOut);
    event TradeSell(address indexed agent, uint256 hskIn, uint256 usdOut);
    event Withdrawn(address indexed to, bool isUsd, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "RiskVault: not owner");
        _;
    }

    modifier onlyAgent() {
        require(msg.sender == agent, "RiskVault: not agent");
        _;
    }

    constructor(address _usd, address _hsk, address _amm) {
        require(_usd != address(0) && _hsk != address(0) && _amm != address(0), "RiskVault: zero address");
        usd = MockToken(_usd);
        hsk = MockToken(_hsk);
        amm = MiniAMM(_amm);
        owner = msg.sender;
    }

    // ------------------------------------------------------------- owner ---

    function setAgent(address _agent) external onlyOwner {
        require(_agent != address(0), "RiskVault: zero agent");
        agent = _agent;
        emit AgentSet(_agent);
    }

    function setLimits(uint256 _maxTradeBps, uint256 _maxDailyLossBps) external onlyOwner {
        require(_maxTradeBps > 0 && _maxTradeBps <= 10_000, "RiskVault: bad trade bps");
        require(_maxDailyLossBps > 0 && _maxDailyLossBps <= 10_000, "RiskVault: bad loss bps");
        maxTradeBps = _maxTradeBps;
        maxDailyLossBps = _maxDailyLossBps;
        emit LimitsSet(_maxTradeBps, _maxDailyLossBps);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(true);
    }

    /// @notice Resume: membersihkan pause manual + auto-pause, dan mengambil
    ///         ulang snapshot hari dari nilai portofolio saat ini (hari baru
    ///         dimulai dari titik resume).
    function resume() external onlyOwner {
        paused = false;
        autoPaused = false;
        dayIndex = _currentDay();
        dayStartValue = portfolioValue();
        daySet = true;
        emit Resumed();
    }

    function withdraw(bool isUsd, uint256 amount, address to) external onlyOwner {
        require(to != address(0), "RiskVault: zero to");
        MockToken token = isUsd ? usd : hsk;
        require(token.transfer(to, amount), "RiskVault: withdraw failed");
        emit Withdrawn(to, isUsd, amount);
    }

    // ------------------------------------------------------------ funding ---

    /// @notice Setor mUSD ke vault (pemanggil harus approve dulu).
    function deposit(uint256 amount) external {
        require(amount > 0, "RiskVault: zero deposit");
        require(usd.transferFrom(msg.sender, address(this), amount), "RiskVault: deposit failed");
        _syncDay();
        emit Deposited(msg.sender, amount);
    }

    // -------------------------------------------------------------- views ---

    /// @notice Nilai portofolio dalam mUSD: saldo mUSD + saldo mHSK yang
    ///         dinilai pada harga spot AMM.
    function portfolioValue() public view returns (uint256) {
        uint256 usdBal = usd.balanceOf(address(this));
        uint256 hskBal = hsk.balanceOf(address(this));
        if (hskBal == 0) return usdBal;
        uint256 reserveB = amm.reserveB();
        if (reserveB == 0) return usdBal;
        uint256 hskValue = (hskBal * amm.reserveA()) / reserveB;
        return usdBal + hskValue;
    }

    /// @notice True bila nilai portofolio sudah jatuh melewati batas rugi harian.
    function lossBreached() public view returns (bool) {
        if (!daySet || dayStartValue == 0) return false;
        uint256 floor = (dayStartValue * (10_000 - maxDailyLossBps)) / 10_000;
        return portfolioValue() < floor;
    }

    function tradingHalted() public view returns (bool) {
        return paused || autoPaused;
    }

    // -------------------------------------------------------- risk engine ---

    /// @notice Picu pemeriksaan risiko (siapa pun boleh memanggil). Bila batas
    ///         rugi harian terlanggar, auto-pause dikunci PERSISTEN di sini —
    ///         panggilan trade sesudahnya pasti ditolak sampai owner resume.
    function enforceRisk() public returns (bool halted) {
        _syncDay();
        if (!autoPaused && lossBreached()) {
            autoPaused = true;
            emit AutoPaused(portfolioValue(), dayStartValue);
        }
        return tradingHalted();
    }

    function _currentDay() internal view returns (uint256) {
        return block.timestamp / 1 days;
    }

    function _syncDay() internal {
        uint256 today = _currentDay();
        if (!daySet || today != dayIndex) {
            dayIndex = today;
            dayStartValue = portfolioValue();
            daySet = true;
        }
    }

    function _preTrade(uint256 tradeValueUsd) internal {
        require(!paused, "RiskVault: paused by owner");
        require(!autoPaused, "RiskVault: auto-paused (daily loss)");
        _syncDay();
        require(!lossBreached(), "RiskVault: daily loss limit breached");
        uint256 value = portfolioValue();
        require(value > 0, "RiskVault: empty vault");
        require(tradeValueUsd * 10_000 <= value * maxTradeBps, "RiskVault: trade size exceeds limit");
    }

    function _postTrade() internal {
        // Tanpa revert (agar trade yang baru terjadi tidak ikut batal):
        // kunci auto-pause secara persisten bila trade barusan menjatuhkan
        // nilai melewati batas rugi harian.
        if (!autoPaused && lossBreached()) {
            autoPaused = true;
            emit AutoPaused(portfolioValue(), dayStartValue);
        }
    }

    // ------------------------------------------------------------- trading ---

    /// @notice Beli mHSK memakai mUSD vault, lewat MiniAMM. Hanya agen.
    function buyHSK(uint256 usdAmount) external onlyAgent returns (uint256 hskOut) {
        require(usdAmount > 0, "RiskVault: zero amount");
        _preTrade(usdAmount);
        require(usd.approve(address(amm), usdAmount), "RiskVault: approve failed");
        hskOut = amm.swapAForB(usdAmount);
        _postTrade();
        emit TradeBuy(msg.sender, usdAmount, hskOut);
    }

    /// @notice Jual mHSK vault menjadi mUSD, lewat MiniAMM. Hanya agen.
    ///         Ukuran trade dinilai dalam mUSD pada harga spot.
    function sellHSK(uint256 hskAmount) external onlyAgent returns (uint256 usdOut) {
        require(hskAmount > 0, "RiskVault: zero amount");
        uint256 reserveB = amm.reserveB();
        require(reserveB > 0, "RiskVault: no liquidity");
        uint256 tradeValueUsd = (hskAmount * amm.reserveA()) / reserveB;
        _preTrade(tradeValueUsd);
        require(hsk.approve(address(amm), hskAmount), "RiskVault: approve failed");
        usdOut = amm.swapBForA(hskAmount);
        _postTrade();
        emit TradeSell(msg.sender, hskAmount, usdOut);
    }
}
