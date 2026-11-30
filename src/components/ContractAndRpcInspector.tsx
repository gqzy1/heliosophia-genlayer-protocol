import FULL_CONTRACT_SOURCE from '../../contracts/heliosophia_ledger.py?raw';
import React, { useState } from 'react';
import {
  deployHeliosophiaFromBrowser,
  INITIAL_DEPLOYMENT_BRIDGE,
  readDiscoveryCountFromStudionet,
  readDiscoveryFromStudionet,
  STUDIONET_CHAIN_CONFIG,
  StudionetRpcTelemetry,
} from '../config/studionet';
import { WalletConnectionState } from '../types/heliosophia';
import { soundInstrument } from '../audio/mechanicalSound';

interface Props {
  rpcTelemetry: StudionetRpcTelemetry | null;
  onRefreshRpc: (txMethod: 'eth_chainId' | 'eth_blockNumber' | 'net_version') => void;
  customContractAddr: string;
  onChangeContractAddr: (addr: string) => void;
  wallet: WalletConnectionState;
  onConnectMetaMask: () => Promise<void>;
  onConnectSdkSigner: () => void;
  lang: 'en' | 'zh';
}



export const ContractAndRpcInspector: React.FC<Props> = ({
  rpcTelemetry,
  onRefreshRpc,
  customContractAddr,
  onChangeContractAddr,
  wallet,
  onConnectMetaMask,
  onConnectSdkSigner,
  lang,
}) => {
  const [copied, setCopied] = useState(false);
  const [queryId, setQueryId] = useState('HLS-2026-0104');
  const [readResult, setReadResult] = useState<string>('');
  const [deployStatus, setDeployStatus] = useState<string>('');
  const [isDeploying, setIsDeploying] = useState(false);

  const handleCopyCode = () => {
    soundInstrument.playApertureClick();
    navigator.clipboard.writeText(FULL_CONTRACT_SOURCE).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDeployFromBrowser = async () => {
    soundInstrument.playApertureClick();
    if (!wallet.connected) {
      onConnectSdkSigner();
    }
    setIsDeploying(true);
    setDeployStatus('Broadcasting deployContract transaction to Studionet (61999)...');
    try {
      const res = await deployHeliosophiaFromBrowser(FULL_CONTRACT_SOURCE, (_phase, detail) => {
        if (detail) setDeployStatus(detail);
      });
      if (res.contractAddress) {
        onChangeContractAddr(res.contractAddress);
      }
      setDeployStatus(`Contract deployed & FINALIZED! Address: ${res.contractAddress} (Tx: ${res.txHash})`);
      soundInstrument.playEpistemicSeal();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Browser deployment failed';
      setDeployStatus(`Deployment error: ${msg}`);
    } finally {
      setIsDeploying(false);
    }
  };

  const handleReadDiscovery = async () => {
    soundInstrument.playApertureClick();
    try {
      setReadResult(`Reading get_discovery("${queryId}") from ${customContractAddr}...`);
      const data = await readDiscoveryFromStudionet(customContractAddr, queryId);
      setReadResult(data);
    } catch (err: unknown) {
      setReadResult(err instanceof Error ? err.message : 'readContract error');
    }
  };

  const handleReadCount = async () => {
    soundInstrument.playApertureClick();
    try {
      setReadResult(`Reading get_discovery_count() from ${customContractAddr}...`);
      const count = await readDiscoveryCountFromStudionet(customContractAddr);
      setReadResult(JSON.stringify({ discovery_count: count, contract: customContractAddr }, null, 2));
    } catch (err: unknown) {
      setReadResult(err instanceof Error ? err.message : 'readContract error');
    }
  };

  return (
    <div className="space-y-8">
      {/* Deployment Bridge & Browser Deployer Banner */}
      <div className="p-5 border border-hairline dark:border-nocturneRule bg-linen/70 dark:bg-nocturneSurface grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-7 space-y-2">
          <div className="font-mono text-xs uppercase tracking-widest text-vermilion">
            § ON-CHAIN CONTRACT BINDING & BROWSER DEPLOYER (`src/config/deployment.json`)
          </div>
          <h3 className="font-serif text-2xl">
            {customContractAddr
              ? lang === 'en'
                ? `Mounted Studionet Contract: ${customContractAddr.slice(0, 12)}...`
                : `已挂载 Studionet 链上合约: ${customContractAddr.slice(0, 12)}...`
              : lang === 'en'
              ? 'Mount or Deploy HeliosophiaLedger on GenLayer Studionet (61999)'
              : '在 GenLayer Studionet (61999) 上挂载或直接部署 HeliosophiaLedger'}
          </h3>
          <p className="text-xs text-graphite dark:text-stone-300 leading-relaxed">
            {INITIAL_DEPLOYMENT_BRIDGE.notice}
          </p>
          <div className="flex flex-wrap gap-2 pt-1 font-mono text-xs">
            <button
              onClick={handleDeployFromBrowser}
              disabled={isDeploying}
              className="px-3.5 py-2 bg-vermilion text-alabaster font-semibold hover:opacity-90 transition disabled:opacity-50"
            >
              {isDeploying
                ? 'Deploying to Studionet...'
                : lang === 'en'
                ? '⛓ Deploy Contract from Browser (client.deployContract)'
                : '⛓ 在浏览器内一键部署合约上链 (deployContract)'}
            </button>
            {!wallet.connected && (
              <button
                onClick={onConnectMetaMask}
                className="px-3 py-2 border border-carbon dark:border-alabaster"
              >
                {lang === 'en' ? 'Connect MetaMask' : '连接 MetaMask'}
              </button>
            )}
          </div>
          {deployStatus && (
            <div className="font-mono text-xs text-verdigris pt-1 break-all">{deployStatus}</div>
          )}
        </div>

        <div className="lg:col-span-5 space-y-2">
          <label className="block font-mono text-[11px] uppercase">
            {lang === 'en'
              ? 'Active HeliosophiaLedger Contract Address (Chain ID: 61999)'
              : '当前激活的 HeliosophiaLedger 合约地址 (Chain ID: 61999)'}
          </label>
          <input
            type="text"
            value={customContractAddr}
            onChange={(e) => onChangeContractAddr(e.target.value)}
            placeholder="0x... (Auto-populated by deploy:studionet or Browser Deploy)"
            className="w-full px-3 py-2 border border-hairline dark:border-nocturneRule bg-alabaster dark:bg-nocturneBg font-mono text-xs"
          />
        </div>
      </div>

      {/* On-Chain State Reader (`client.readContract`) */}
      <div className="p-5 border border-hairline dark:border-nocturneRule bg-alabaster dark:bg-nocturneBg space-y-4">
        <div className="font-mono text-xs uppercase tracking-widest text-vermilion">
          § LIVE ON-CHAIN STATE READER (`client.readContract`)
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label className="block font-mono text-[11px] uppercase mb-1">
              Discovery ID (`get_discovery`)
            </label>
            <input
              type="text"
              value={queryId}
              onChange={(e) => setQueryId(e.target.value)}
              className="w-full px-3 py-2 border border-hairline dark:border-nocturneRule bg-linen dark:bg-nocturneSurface font-mono text-xs"
            />
          </div>
          <button
            onClick={handleReadDiscovery}
            className="px-4 py-2 bg-carbon dark:bg-alabaster text-alabaster dark:text-carbon font-mono text-xs uppercase font-semibold"
          >
            Read get_discovery()
          </button>
          <button
            onClick={handleReadCount}
            className="px-4 py-2 border border-carbon dark:border-alabaster font-mono text-xs uppercase"
          >
            Read get_discovery_count()
          </button>
        </div>
        {readResult && (
          <pre className="p-3 bg-linen dark:bg-nocturneSurface border border-hairline dark:border-nocturneRule font-mono text-xs overflow-x-auto">
            {readResult}
          </pre>
        )}
      </div>

      {/* Live Studionet 61999 JSON-RPC Inspector & Python Intelligent Contract */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 p-5 border border-hairline dark:border-nocturneRule bg-alabaster dark:bg-nocturneBg space-y-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider text-vermilion">
              LIVE STUDIONET 61999 JSON-RPC PROBE
            </span>
            <span className="font-mono text-xs tabular-nums">
              {rpcTelemetry ? `${rpcTelemetry.latencyMs} ms` : 'PROBING...'}
            </span>
          </div>

          <div className="text-xs font-mono space-y-1 text-graphite dark:text-stone-300">
            <div>ENDPOINT: {STUDIONET_CHAIN_CONFIG.rpcEndpoint}</div>
            <div>EXPECTED CHAIN ID: 61999 (0xF22F)</div>
          </div>

          <div className="flex flex-wrap gap-2">
            {(['eth_chainId', 'eth_blockNumber', 'net_version'] as const).map((m) => (
              <button
                key={m}
                onClick={() => {
                  soundInstrument.playApertureClick();
                  onRefreshRpc(m);
                }}
                className="px-3 py-1.5 border border-hairline dark:border-nocturneRule bg-linen dark:bg-nocturneSurface font-mono text-xs hover:border-vermilion transition"
              >
                POST {m}
              </button>
            ))}
          </div>

          <pre className="p-3 bg-linen dark:bg-nocturneSurface border border-hairline dark:border-nocturneRule font-mono text-[11px] overflow-x-auto leading-relaxed">
            {rpcTelemetry ? rpcTelemetry.rawJsonPayload : '// Probing https://studio.genlayer.com/api ...'}
          </pre>
        </div>

        <div className="lg:col-span-7 p-5 border border-hairline dark:border-nocturneRule bg-alabaster dark:bg-nocturneBg space-y-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-wider text-graphite dark:text-stone-300">
              contracts/heliosophia_ledger.py (Full GenVM Intelligent Contract)
            </span>
            <button
              onClick={handleCopyCode}
              className="px-3 py-1 border border-hairline dark:border-nocturneRule font-mono text-xs hover:border-carbon transition"
            >
              {copied ? 'COPIED ✓' : 'COPY CONTRACT'}
            </button>
          </div>
          <pre className="p-4 bg-linen dark:bg-nocturneSurface border border-hairline dark:border-nocturneRule font-mono text-[11px] overflow-x-auto leading-relaxed max-h-[360px]">
            {FULL_CONTRACT_SOURCE}
          </pre>
        </div>
      </div>
    </div>
  );
};
