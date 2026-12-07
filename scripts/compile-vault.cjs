const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');
const ROOT = path.resolve(__dirname, '..');

function compile(extraSources = {}) {
  const input = {
    language: 'Solidity',
    sources: {
      'contracts/RewardVault.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/RewardVault.sol'), 'utf8') },
      'contracts/TaxTreasury.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/TaxTreasury.sol'), 'utf8') },
      'contracts/VoucherRewardVault.sol': { content: fs.readFileSync(path.join(ROOT, 'contracts/VoucherRewardVault.sol'), 'utf8') },
      ...extraSources,
    },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      // Conservative EVM target: do not assume PUSH0/transient storage support on BSC.
      evmVersion: 'paris',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'metadata'] } },
    },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input), {
    import(importPath) {
      if (!importPath.startsWith('@openzeppelin/contracts/') || importPath.includes('..')) {
        return { error: `Unsupported import: ${importPath}` };
      }
      try { return { contents: fs.readFileSync(require.resolve(importPath), 'utf8') }; }
      catch { return { error: `Cannot read ${importPath}` }; }
    },
  }));
  const errors = output.errors || [];
  for (const issue of errors) {
    if (issue.severity === 'error') throw new Error(issue.formattedMessage);
    if (require.main === module) process.stderr.write(issue.formattedMessage);
  }
  const contract = output.contracts['contracts/RewardVault.sol'].RewardVault;
  const artifact = {
    contractName: 'RewardVault', compiler: solc.version(), evmVersion: 'paris',
    abi: contract.abi, bytecode: '0x' + contract.evm.bytecode.object,
    deployedBytecode: '0x' + contract.evm.deployedBytecode.object,
    metadata: JSON.parse(contract.metadata),
  };
  return { artifact, contracts: output.contracts, input };
}

if (require.main === module) {
  const { artifact, input, contracts } = compile();
  const directory = path.join(ROOT, 'artifacts');
  fs.mkdirSync(directory, { recursive: true });
  const voucher = contracts['contracts/VoucherRewardVault.sol'].VoucherRewardVault;
  const voucherArtifact={contractName:'VoucherRewardVault',compiler:solc.version(),evmVersion:'paris',abi:voucher.abi,bytecode:'0x'+voucher.evm.bytecode.object,deployedBytecode:'0x'+voucher.evm.deployedBytecode.object,metadata:JSON.parse(voucher.metadata)};
  fs.writeFileSync(path.join(directory,'VoucherRewardVault.json'),JSON.stringify(voucherArtifact,null,2)+'\n');
  fs.writeFileSync(path.join(directory,'VoucherRewardVault.abi.json'),JSON.stringify(voucherArtifact.abi,null,2)+'\n');
  const tax = contracts['contracts/TaxTreasury.sol'].TaxTreasury;
  const taxArtifact = { contractName: 'TaxTreasury', compiler: solc.version(), evmVersion: 'paris', abi: tax.abi, bytecode: '0x' + tax.evm.bytecode.object, deployedBytecode: '0x' + tax.evm.deployedBytecode.object, metadata: JSON.parse(tax.metadata) };
  fs.writeFileSync(path.join(directory, 'TaxTreasury.json'), JSON.stringify(taxArtifact, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, 'TaxTreasury.abi.json'), JSON.stringify(tax.abi, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, 'RewardVault.json'), JSON.stringify(artifact, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, 'RewardVault.abi.json'), JSON.stringify(artifact.abi, null, 2) + '\n');
  // Include imported sources so explorers can verify this build from standard JSON input.
  const expanded = { ...input, sources: { ...input.sources } };
  for (const name of new Set([...Object.keys(artifact.metadata.sources), ...Object.keys(taxArtifact.metadata.sources), ...Object.keys(voucherArtifact.metadata.sources)])) {
    if (!expanded.sources[name]) expanded.sources[name] = { content: fs.readFileSync(require.resolve(name), 'utf8') };
  }
  fs.writeFileSync(path.join(directory, 'standard-input.json'), JSON.stringify(expanded, null, 2) + '\n');
  console.log(`Compiled RewardVault; runtime ${artifact.deployedBytecode.slice(2).length / 2} bytes; ${artifact.compiler}`);
}

module.exports = { compile, ROOT };
