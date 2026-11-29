// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockToken} from "../src/MockToken.sol";
import {MiniAMM} from "../src/MiniAMM.sol";
import {RiskVault} from "../src/RiskVault.sol";

/// @notice Interface cheatcode minimal untuk skrip (tanpa forge-std).
interface VmDeploy {
    function readFile(string calldata path) external view returns (string memory data);
    function parseJson(string calldata json, string calldata key) external pure returns (bytes memory abiEncodedData);
    function addr(uint256 privateKey) external pure returns (address);
    function toString(address value) external pure returns (string memory);
    function toString(uint256 value) external pure returns (string memory);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
    function writeFile(string calldata path, string calldata data) external;
}

/// @title Deploy GridSentinel ke HSK Chain testnet (chain ID 133).
/// @notice Private key dibaca dari `../.wallet.json` (field `private_key`)
///         relatif terhadap root proyek Foundry ini — TIDAK pernah dicetak.
///         Agen ditunjuk = alamat deployer (wallet proyek yang sama; fase
///         agen memakai wallet ini, owner bisa mengganti via setAgent).
///         Hasil akhir ditulis ke `../DEPLOY.md`.
contract Deploy {
    VmDeploy internal constant vm = VmDeploy(0x7109709ECfa91a80626fF3989D68f67F5b1DD12D);

    uint256 internal constant POOL_SEED = 100_000 ether; // per sisi
    uint256 internal constant VAULT_FUND = 50_000 ether; // mUSD

    function run() external {
        string memory json = vm.readFile("../.wallet.json");
        // Catatan: parseJson Foundry MENGKONVERSI string hex "0x..." menjadi
        // bytes32 — jadi decode sebagai bytes32, BUKAN string (decode string
        // akan revert; terverifikasi di proyek scratch dengan kunci dummy).
        bytes32 pkBytes = abi.decode(vm.parseJson(json, ".private_key"), (bytes32));
        uint256 pk = uint256(pkBytes);
        address deployer = vm.addr(pk);

        vm.startBroadcast(pk);

        MockToken usd = new MockToken("Mock USD", "mUSD");
        MockToken hsk = new MockToken("Mock HSK", "mHSK");
        MiniAMM amm = new MiniAMM(address(usd), address(hsk));
        RiskVault vault = new RiskVault(address(usd), address(hsk), address(amm));

        // Seed likuiditas pool 100.000 / 100.000 (harga awal 1 mHSK = 1 mUSD).
        usd.mint(deployer, POOL_SEED);
        hsk.mint(deployer, POOL_SEED);
        usd.approve(address(amm), POOL_SEED);
        hsk.approve(address(amm), POOL_SEED);
        amm.addLiquidity(POOL_SEED, POOL_SEED);

        // Danai vault dengan 50.000 mUSD untuk modal trading agen.
        usd.mint(deployer, VAULT_FUND);
        usd.approve(address(vault), VAULT_FUND);
        vault.deposit(VAULT_FUND);

        // Agen = wallet proyek (deployer). Bisa diganti owner kapan pun.
        vault.setAgent(deployer);

        vm.stopBroadcast();

        string memory md = string.concat(
            "# GridSentinel - DEPLOY (HSK Chain Testnet)\n\n",
            "- Chain ID: ",
            vm.toString(block.chainid),
            "\n- Deployer / owner / agen: ",
            vm.toString(deployer),
            "\n- RPC: https://testnet.hsk.xyz\n",
            "- Explorer: https://testnet-explorer.hskchain.net\n\n",
            "## Alamat kontrak\n\n",
            "- MockToken mUSD: ",
            vm.toString(address(usd)),
            "\n- MockToken mHSK: ",
            vm.toString(address(hsk)),
            "\n- MiniAMM (pool mUSD/mHSK): ",
            vm.toString(address(amm)),
            "\n- RiskVault: ",
            vm.toString(address(vault)),
            "\n\n## Seed awal\n\n",
            "- Likuiditas pool: 100.000 mUSD + 100.000 mHSK (harga awal 1 mHSK = 1 mUSD)\n",
            "- Modal vault: 50.000 mUSD\n",
            "- Batas vault default: max trade 25% portofolio per transaksi, batas rugi harian 10%\n",
            "- Hash tx deploy: lihat `contracts/broadcast/Deploy.s.sol/133/run-latest.json`\n"
        );
        vm.writeFile("../DEPLOY.md", md);
    }
}
