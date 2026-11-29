// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockToken — ERC20 sederhana untuk testnet GridSentinel.
/// @notice Mint publik DIBATASI per panggilan (MAX_MINT_PER_CALL) supaya tidak
///         ada yang mencetak tanpa batas dalam satu transaksi. Hanya untuk
///         testnet/demo — bukan token produksi.
contract MockToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals = 18;
    uint256 public totalSupply;

    /// @notice Batas mint per panggilan: 1.000.000 token (18 desimal).
    uint256 public constant MAX_MINT_PER_CALL = 1_000_000 ether;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory _name, string memory _symbol) {
        name = _name;
        symbol = _symbol;
    }

    /// @notice Mint publik terbatas — untuk faucet/demo testnet.
    function mint(address to, uint256 amount) external {
        require(to != address(0), "MockToken: mint to zero");
        require(amount <= MAX_MINT_PER_CALL, "MockToken: mint cap exceeded");
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "MockToken: allowance too low");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - amount;
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) internal {
        require(to != address(0), "MockToken: transfer to zero");
        require(balanceOf[from] >= amount, "MockToken: balance too low");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }
}
